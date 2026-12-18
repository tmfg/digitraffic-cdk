import type { Writable } from "node:stream";
import { isUndefined, lowerFirst, mapKeys, omitBy } from "es-toolkit";
import { getEnvVariableOrElse, stringifyValue } from "../../../utils/utils.js";
import { EnvKeys } from "../environment.js";
import { WIDE_CONTEXT } from "./wide-context.js";

/** Logging level */
export type LOG_LEVEL = "DEBUG" | "INFO" | "WARN" | "ERROR";
export type LoggerMethodType = `${string}.${string}`;

/**
 * Configuration object for configuring the Digitraffic logging utility
 * @see {@link DtLogger}
 */
export interface LoggerConfiguration {
  /** Name of the lambda */
  lambdaName?: string;
  /** The file name where the logging occurs */
  fileName?: string;
  /** The lambda runtime environment */
  runTime?: string;
  /** Custom end point to write the logs to */
  writeStream?: Writable;
}

interface LoggableTypeInternal extends LoggableType {
  level: LOG_LEVEL;
}

/**
 * CustomParams allows to add keys prefixed with `custom` keyword to be added to an
 * object.
 */
export interface CustomParams {
  /** do not log your apikey! */
  customApikey?: never;
  /** do not log your apikey! */
  customApiKey?: never;
  [key: `custom${Capitalize<string>}Count`]: number;

  [key: `custom${Capitalize<string>}`]:
    | string
    | number
    | bigint
    | boolean
    | Date
    | null
    | undefined;
}

/**
 * Digitraffic logging object.
 *
 * `method` property is the only required propetry. {@link CustomParams} can be added by
 * prefixin the property with keyword `custom`. The prefix is removed before writing to
 * logging end point.
 *
 * @see {@link CustomParams}
 */
export interface LoggableType extends CustomParams {
  /**
   * Name of the method logging the message.
   *
   * TODO: Write the value also as OpenTelemetry `code.function.name` and later replace `method` with it.
   * Wait until the shared OpenSearch index no longer maps `code` as a number (ATON wrote it, the index rotates every 3 months).
   */
  method: LoggerMethodType;
  /** Message to log, optional */
  message?: string;
  /** context, optional */
  context?: string;
  /** Duration of the operation in seconds, optional. Defaults to tookMs in seconds */
  duration?: number;
  /** Type of message, optional */
  type?: string;
  /** Stack trace, optional. Written as exception.stacktrace, defaults to the stack of the error */
  stack?: string | undefined;
  /**
   * Amount of time some operation took in milliseconds, optional.
   *
   * TODO: Remove when the OpenSearch monitors and dashboards use `duration` (written from this in seconds),
   * e.g. the AFIR lead time monitors and charts.
   */
  tookMs?: number;
  /**
   * Pass the error object itself, not its message, so that the error type and stack are logged.
   * Written as exception.type, exception.message and exception.stacktrace, and sets error_type.
   * For an error without an object, pass the message and set customError_type.
   */
  error?: unknown;
}

/**
 * Helper class for json-logging.
 *
 * Logged line will include:
 * * log-level
 * * lambdaName (taken from process environment)
 * * runtime (taken from process environment)
 * * the actual message (as json or as string)
 */
export class DtLogger {
  readonly appName?: string;
  readonly lambdaName?: string;
  readonly runtime?: string;

  readonly writeStream: Writable;

  /**
   * Create a new Logger instance.
   * @constructor
   * @param {LoggerConfiguration?} [config] - Accepts configuration options @see {@link LoggerConfiguration}
   */
  constructor(config?: LoggerConfiguration) {
    this.appName = getEnvVariableOrElse(EnvKeys.APP_NAME, undefined);
    this.lambdaName =
      config?.lambdaName ??
      getEnvVariableOrElse("AWS_LAMBDA_FUNCTION_NAME", "unknown lambda name");
    this.runtime =
      config?.runTime ??
      getEnvVariableOrElse("AWS_EXECUTION_ENV", "unknown runtime");
    this.writeStream = config?.writeStream ?? process.stdout;
  }

  /**
   * Log given message with level DEBUG.  This will not be forwarded to centralized logging system!.
   *
   * @param message anything
   * @see {@link LoggableType}
   * @see {@link DtLogger.log}
   */
  debug(message: unknown): void {
    const logMessage = {
      message,
      level: "DEBUG",
      app: this.appName,
      lambdaName: this.lambdaName,
      runtime: this.runtime,
    };

    this.writeStream.write(`${JSON.stringify(logMessage)}\n`);
  }

  /**
   * Log given message with level INFO
   *
   * @param message Json-object to log
   * @see {@link LoggableType}
   * @see {@link DtLogger.log}
   */
  info(message: LoggableType): void {
    this.log({ ...message, level: "INFO" });
  }

  /**
   * Log given message with level WARN
   *
   * @param message Json-object to log
   * @see {@link LoggableType}
   * @see {@link DtLogger.log}
   */
  warn(message: LoggableType): void {
    this.log({ ...message, level: "WARN" });
  }
  /**
   * Log given message with level INFO
   *
   * @param message Json-object to log
   * @see {@link LoggableType}
   * @see {@link DtLogger.log}
   */
  error(message: LoggableType): void {
    this.log({
      ...message,
      level: "ERROR",
    });
  }

  /**
   * Log message with given log level.
   *
   * Some metadata is also added to the message:
   * * runtime     - can be configured with constructor or inferred from environment
   * * lambdaName  - can be configured with constructor or inferred from environment
   *
   * @param message Json-object to log
   * @see {@link LoggableType}
   */
  private log(message: LoggableTypeInternal): void {
    // Append always method to message
    if (
      !message.message?.length ||
      !message.message?.includes(message.method)
    ) {
      message.message = `${message.method} ${message.message ?? ""}`;
    }

    const { error, stack, ...fields } = message;
    const hasError = error !== undefined && error !== null;

    // A given error type is kept, otherwise it is taken from the error
    const errorTypeKey = WIDE_CONTEXT.ERROR_TYPE;
    const loggable: LoggableType =
      hasError && fields[errorTypeKey] === undefined
        ? { ...fields, [errorTypeKey]: errorTypeOf(error) }
        : fields;

    const messageFields = removePrefix("custom", loggable);
    if (
      messageFields.duration === undefined &&
      typeof messageFields.tookMs === "number"
    ) {
      messageFields.duration = tookMsToDuration(messageFields.tookMs);
    }
    messageFields.message = this.appendMessageFieldsToMessage(messageFields);
    const logMessage = {
      ...messageFields,
      ...exceptionFieldsOf(hasError ? error : undefined, stack),
      app: this.appName,
      lambdaName: this.lambdaName,
      runtime: this.runtime,
    };

    this.writeStream.write(`${JSON.stringify(logMessage)}\n`);
  }

  private appendMessageFieldsToMessage(message: LoggableType): string {
    // The order is not guaranteed to be alphabetical etc.
    const fielValuePairs = Object.entries(message)
      // Remove fields not logged in message field
      .filter(([key]) => {
        return (
          !["message", "level", "method"].includes(key) &&
          !(message.message ?? "").includes(`${key}=`)
        );
      })
      // Map value to string
      .map(([key, value]) => `${key}=${valueToString(value)}`)
      .join(" ");
    return `${message.message ?? ""}${
      fielValuePairs ? ` ${fielValuePairs}` : ""
    }`;
  }
}

/**
 * OpenTelemetry uses seconds for durations.
 */
function tookMsToDuration(tookMs: number): number {
  return tookMs / 1000;
}

/**
 * OpenTelemetry error.type: the name of an Error, otherwise the OpenTelemetry fallback "_OTHER",
 * so that the values stay few.
 */
export function errorTypeOf(error: unknown): string {
  return error instanceof Error ? error.name : "_OTHER";
}

/**
 * OpenTelemetry exception.type: the name of an Error, undefined for other values.
 */
export function exceptionTypeOf(error: unknown): string | undefined {
  return error instanceof Error ? error.name : undefined;
}

/**
 * OpenTelemetry exception.message: the message of an Error, a string as is, other values as JSON or util.inspect.
 */
export function exceptionMessageOf(error: unknown): string | undefined {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === "string" || error === undefined
    ? error
    : stringifyValue(error);
}

/**
 * OpenTelemetry exception.type, exception.message and exception.stacktrace. Fields without a value are
 * left out, so that they do not hide the same fields given as custom parameters (e.g. by HttpLogger).
 */
function exceptionFieldsOf(
  error: unknown,
  stack: string | undefined,
): Record<string, string> {
  return omitBy(
    {
      "exception.type": exceptionTypeOf(error),
      "exception.message": exceptionMessageOf(error),
      "exception.stacktrace":
        stack || (error instanceof Error ? error.stack : undefined),
    },
    isUndefined,
  ) as Record<string, string>;
}

/**
 * Removes given prefixes from the keys of the object.
 */
function removePrefix(prefix: string, loggable: LoggableType): LoggableType {
  return mapKeys(loggable, (_index, key: string) =>
    key.startsWith(prefix) ? lowerFirst(key.replace(prefix, "")) : key,
  ) as unknown as LoggableType;
}

function valueToString(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  } else if (value === null) {
    return "null";
  } else if (value instanceof Date) {
    return value.toISOString();
  } else if (typeof value !== "string") {
    return JSON.stringify(value);
  } else if (value.includes("=")) {
    return JSON.stringify(value);
  }
  return value;
}
