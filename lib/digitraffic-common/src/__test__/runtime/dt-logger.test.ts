import { Writable } from "node:stream";
import { describe, expect, test } from "vitest";
import type {
  LoggableType,
  LoggerConfiguration,
} from "../../aws/runtime/logging/dt-logger.js";
import { DtLogger } from "../../aws/runtime/logging/dt-logger.js";

const LOG_LINE: LoggableType = {
  method: "dt-logger.test",
  message: "FOO",
};

const EXPECTED_LOG_LINE: LoggableType = {
  method: "dt-logger.test",
  message: "dt-logger.test FOO",
};

describe("dt-logger", () => {
  function assertLog<T>(
    config: LoggerConfiguration,
    message: LoggableType,
    expected: NonNullable<T>,
  ): void {
    assertWrite(
      config,
      (logger: DtLogger) => {
        logger.info(message);
      },
      expected,
    );
  }

  function assertDebug<T>(
    config: LoggerConfiguration,
    message: unknown,
    expected: NonNullable<T>,
  ): void {
    assertWrite(
      config,
      (logger: DtLogger) => {
        logger.debug(message);
      },
      expected,
    );
  }

  function assertError<T>(
    config: LoggerConfiguration,
    message: LoggableType,
    expected: NonNullable<T>,
  ): void {
    assertWrite(
      config,
      (logger: DtLogger) => {
        logger.error(message);
      },
      expected,
    );
  }

  function assertWrite<T>(
    config: LoggerConfiguration,
    writeFunction: (logger: DtLogger) => void,
    expected: NonNullable<T>,
  ): void {
    const logged: string[] = [];
    const writeStream = new Writable({
      write: (chunk: Buffer) => {
        logged.push(chunk.toString());
      },
    });

    const logger = new DtLogger({
      ...config,
      ...{ writeStream: writeStream },
    });

    writeFunction(logger);

    expect(logged.length).toBe(1);

    const loggedLine = JSON.parse(logged[0]!) as {
      "exception.stacktrace"?: string;
      [key: string]: unknown;
    };
    console.info(loggedLine);

    if (
      typeof expected === "object" &&
      "exception.stacktrace" in expected &&
      expected["exception.stacktrace"]
    ) {
      const stack = loggedLine["exception.stacktrace"];
      expect(stack).toBeDefined();
      // stack should be multiline string
      const stackLines: string[] = (stack as string).split("\n");
      expect(stackLines.length).toBeGreaterThanOrEqual(2);
      expect(stackLines[0]).toEqual(expected["exception.stacktrace"]);

      expect(stackLines[1]?.trim()?.startsWith("at ")).toBe(true);

      delete loggedLine["exception.stacktrace"];
      delete expected["exception.stacktrace"];
    }

    expect(loggedLine).toMatchObject(expected);
  }

  test("custom date, number, text and '=' values", () => {
    const date = new Date();
    assertLog(
      {},
      {
        ...LOG_LINE,
        customDate: date,
        customNumber: 123,
        customText: "abc",
        customEqualsText: "foo=bar",
      },
      {
        method: EXPECTED_LOG_LINE.method,
        message: `${EXPECTED_LOG_LINE.message} date=${date.toISOString()} number=123 text=abc equalsText="foo=bar"`,
        date: date.toISOString(),
        number: 123,
        text: "abc",
      },
    );
  });

  test("custom count should be a number", () => {
    assertLog(
      {},
      {
        ...LOG_LINE,
        customFooCount: 123,
      },
      {
        method: EXPECTED_LOG_LINE.method,
        message: `${EXPECTED_LOG_LINE.message} fooCount=123`,
        fooCount: 123,
      },
    );
  });

  test("default values", () => {
    assertLog({}, LOG_LINE, {
      method: EXPECTED_LOG_LINE.method,
      message: EXPECTED_LOG_LINE.message,
      level: "INFO",
    });
  });

  test("method not duplicated", () => {
    assertLog({}, EXPECTED_LOG_LINE, {
      method: EXPECTED_LOG_LINE.method,
      message: EXPECTED_LOG_LINE.message,
      level: "INFO",
    });
  });

  test("set lambdaName", () => {
    const LAMBDA_NAME = "test_lambda_name";

    assertLog({ lambdaName: LAMBDA_NAME }, LOG_LINE, {
      lambdaName: LAMBDA_NAME,
      method: EXPECTED_LOG_LINE.method,
      message: EXPECTED_LOG_LINE.message,
      level: "INFO",
    });
  });

  test("set runtime", () => {
    const RUNTIME = "test_runtime";

    assertLog({ runTime: RUNTIME }, LOG_LINE, {
      message: EXPECTED_LOG_LINE.message,
      method: EXPECTED_LOG_LINE.method,
      level: "INFO",
      runtime: RUNTIME,
    });
  });

  test("debug - string", () => {
    const DEBUG_STRING = "debug string";

    assertDebug({}, DEBUG_STRING, {
      message: DEBUG_STRING,
      level: "DEBUG",
    });
  });

  test("debug - json", () => {
    const DEBUG_JSON = {
      debug: "debug",
      thing: 42,
    };

    assertDebug({}, DEBUG_JSON, {
      message: {
        debug: "debug",
        thing: 42,
      },
      level: "DEBUG",
    });
  });

  test("error - Error string", () => {
    const error = "FAIL!";
    assertError(
      {},
      {
        ...LOG_LINE,
        error,
      },
      {
        ...EXPECTED_LOG_LINE,
        message: `${EXPECTED_LOG_LINE.message} error_type=_OTHER`,
        "exception.message": "FAIL!",
        error_type: "_OTHER",
        level: "ERROR",
      },
    );
  });

  test("error - Error object", () => {
    const error = {
      errorMessage: "FAIL!",
      errorCode: 123,
    };
    assertError(
      {},
      {
        ...LOG_LINE,
        error,
      },
      {
        ...EXPECTED_LOG_LINE,
        message: `${EXPECTED_LOG_LINE.message} error_type=_OTHER`,
        "exception.message": '{"errorMessage":"FAIL!","errorCode":123}',
        error_type: "_OTHER",
        level: "ERROR",
      },
    );
  });

  test("error - Error", () => {
    const error = new Error("FAIL!");
    assertError(
      {},
      {
        ...LOG_LINE,
        error,
      },
      {
        ...EXPECTED_LOG_LINE,
        message: `${EXPECTED_LOG_LINE.message} error_type=Error`,
        "exception.type": "Error",
        "exception.message": "FAIL!",
        error_type: "Error",
        level: "ERROR",
      },
    );
  });

  test("error - Error with stack", () => {
    let error: Error | unknown;

    try {
      // @ts-expect-error
      console.log(`Result: ${undefined.length}`);
    } catch (e: unknown) {
      // @ts-expect-error
      console.debug(`Failed message: ${e.message}`);
      console.debug(`Failed stack: ${(e as Error).stack}`);
      error = e;
    }

    assertError(
      {},
      {
        ...LOG_LINE,
        error,
      },
      {
        ...EXPECTED_LOG_LINE,
        message: `${EXPECTED_LOG_LINE.message} error_type=TypeError`,
        "exception.type": "TypeError",
        "exception.message":
          "Cannot read properties of undefined (reading 'length')",
        error_type: "TypeError",
        level: "ERROR",
        "exception.stacktrace":
          "TypeError: Cannot read properties of undefined (reading 'length')",
      },
    );
  });

  test("error - given error type is not overwritten", () => {
    assertError(
      {},
      {
        ...LOG_LINE,
        error: new TypeError("FAIL!"),
        customError_type: "MqttSendFailed",
      },
      {
        ...EXPECTED_LOG_LINE,
        message: `${EXPECTED_LOG_LINE.message} error_type=MqttSendFailed`,
        "exception.type": "TypeError",
        "exception.message": "FAIL!",
        error_type: "MqttSendFailed",
        level: "ERROR",
      },
    );
  });

  test("warn - error type is set from error", () => {
    assertWrite(
      {},
      (logger: DtLogger) => {
        logger.warn({ ...LOG_LINE, error: new RangeError("FAIL!") });
      },
      {
        ...EXPECTED_LOG_LINE,
        message: `${EXPECTED_LOG_LINE.message} error_type=RangeError`,
        error_type: "RangeError",
        level: "WARN",
      },
    );
  });

  function logErrorLine(message: LoggableType): Record<string, unknown> {
    const logged: string[] = [];
    const logger = new DtLogger({
      writeStream: new Writable({
        write: (chunk: Buffer) => {
          logged.push(chunk.toString());
        },
      }),
    });

    logger.error(message);

    return JSON.parse(logged[0]!) as Record<string, unknown>;
  }

  test.each([
    ["without error", undefined],
    ["with null error", null],
  ])("error - no error type or exception fields %s", (_description, error) => {
    const loggedLine = logErrorLine({ ...LOG_LINE, error });

    expect(loggedLine).not.toHaveProperty("error_type");
    expect(loggedLine).not.toHaveProperty(["exception.type"]);
    expect(loggedLine).not.toHaveProperty(["exception.message"]);
    expect(loggedLine).not.toHaveProperty(["exception.stacktrace"]);
  });

  test("error - error type is set also for an empty error", () => {
    const loggedLine = logErrorLine({ ...LOG_LINE, error: "" });

    expect(loggedLine).toHaveProperty("error_type", "_OTHER");
    expect(loggedLine).toHaveProperty(["exception.message"], "");
  });

  test("error - old error and stack fields are not written", () => {
    const loggedLine = logErrorLine({ ...LOG_LINE, error: new Error("FAIL!") });

    expect(loggedLine).not.toHaveProperty("error");
    expect(loggedLine).not.toHaveProperty("stack");
    expect(loggedLine).toHaveProperty(["exception.stacktrace"]);
  });

  test("error - string error has no exception type", () => {
    const loggedLine = logErrorLine({ ...LOG_LINE, error: "FAIL!" });

    expect(loggedLine).not.toHaveProperty(["exception.type"]);
    expect(loggedLine).not.toHaveProperty(["exception.stacktrace"]);
  });

  test("error - a value that JSON cannot write is logged as a string", () => {
    const loggedLine = logErrorLine({ ...LOG_LINE, error: 1n });

    expect(loggedLine).toHaveProperty(["exception.message"], "1n");
    expect(loggedLine).toHaveProperty("error_type", "_OTHER");
  });

  test("error - given stack is used instead of the stack of the error", () => {
    const loggedLine = logErrorLine({
      ...LOG_LINE,
      error: new Error("FAIL!"),
      stack: "given stack",
    });

    expect(loggedLine).toHaveProperty(["exception.stacktrace"], "given stack");
  });

  test("exception fields given as custom parameters are kept when there is no error", () => {
    const loggedLine = logErrorLine({
      ...LOG_LINE,
      "customException.type": "TypeError",
      "customException.message": "fetch failed",
    });

    expect(loggedLine).toHaveProperty(["exception.type"], "TypeError");
    expect(loggedLine).toHaveProperty(["exception.message"], "fetch failed");
  });

  test("duration is tookMs in seconds", () => {
    const loggedLine = logErrorLine({ ...LOG_LINE, tookMs: 1234 });

    expect(loggedLine).toHaveProperty("tookMs", 1234);
    expect(loggedLine).toHaveProperty("duration", 1.234);
  });

  test.each([
    ["duration", { duration: 5 }],
    ["customDuration", { customDuration: 5 }],
  ])("given %s is not overwritten by tookMs", (_description, given) => {
    const loggedLine = logErrorLine({ ...LOG_LINE, tookMs: 1234, ...given });

    expect(loggedLine).toHaveProperty("duration", 5);
  });

  test("no duration without tookMs", () => {
    const loggedLine = logErrorLine(LOG_LINE);

    expect(loggedLine).not.toHaveProperty("duration");
  });
});
