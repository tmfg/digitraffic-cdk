import { isUndefined, omitBy, snakeCase } from "es-toolkit";
import type { LoggerMethodType } from "./dt-logger.js";
import {
  errorTypeOf,
  exceptionMessageOf,
  exceptionTypeOf,
} from "./dt-logger.js";
import { logger } from "./dt-logger-default.js";
import { WIDE_CONTEXT } from "./wide-context.js";

const METHOD: LoggerMethodType = "HttpLogger.logStatus" as const;

/**
 * Creates request loggers that share integration-level context.
 *
 * Create one factory for the HTTP integration and use {@link logger} for
 * each outbound request. The optional URL template keeps variable path
 * values out of aggregations while the full URL remains available in logs.
 */
export class LoggerFactory {
  private readonly _context: string;
  private readonly _traceId?: string;
  private readonly _urlTemplate?: string;

  constructor(parameters: {
    context: string;
    traceId?: string;
    urlTemplate?: string;
  }) {
    this._context = parameters.context;
    this._traceId = parameters.traceId;
    this._urlTemplate = parameters.urlTemplate;
  }

  /** Creates a timer and logger for one outbound HTTP request. */
  logger(url: string, urlTemplate?: string): HttpLogger {
    return new HttpLogger({
      context: this._context,
      url,
      traceId: this._traceId,
      urlTemplate: urlTemplate ?? this._urlTemplate,
    });
  }
}

/**
 * Logs the outcome and duration of HTTP requests. Usually one, but in case of retries there may be multiple logs for the same logical request.
 *
 * Given context will be reduced to snake_case.
 * Given URL templates will have their scheme and host stripped.
 *
 * Call {@link end} when a response status is available. Call {@link error}
 * when the request fails before a response is received. Each terminal method
 * writes one info-level log entry containing the request context, URL, status
 * or error type, and duration in seconds.
 */
export class HttpLogger {
  private readonly _context: string;
  private readonly _url: string;
  private readonly _urlTemplate?: string;
  private readonly _traceId?: string;

  private _startTime: number;

  constructor(parameters: {
    context: string;
    url: string;
    traceId?: string;
    urlTemplate?: string;
  }) {
    this._context = snakeCase(parameters.context);
    this._url = parameters.url;
    this._traceId = parameters.traceId;
    this._urlTemplate = parameters.urlTemplate
      ? parameters.urlTemplate.replace(
          /^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]+/i,
          "",
        ) || "/"
      : undefined;

    this._startTime = Date.now();
  }

  start(): void {
    this._startTime = Date.now();
  }

  /** Records a received HTTP response and writes the request log entry. */
  logResponse(
    statusCode: number,
    contentLength?: number,
    resendCount?: number,
  ): void {
    const endTime = Date.now();

    this.logStatus({ endTime, statusCode, contentLength, resendCount });
  }

  /**
   * Records a failed request and writes the request log entry.
   *
   * Errors are represented by their name and other values, also strings, as
   * `_OTHER`. The message of the error is written as `exception.message`, the stack trace is left out.
   * Since no response was received, the status code is left undefined.
   */
  logError(
    error: unknown,
    options?: {
      /** When the attempt failed, defaults to now. E.g. a retry may log the failure after the retry delay. */
      readonly endTime?: number;
      readonly resendCount?: number;
    },
  ): void {
    this.logStatus({
      endTime: options?.endTime ?? Date.now(),
      errorType: errorTypeOf(error),
      exceptionType: exceptionTypeOf(error),
      exceptionMessage: exceptionMessageOf(error),
      resendCount: options?.resendCount,
    });
  }

  private logStatus(parameters: {
    endTime: number;
    statusCode?: number;
    contentLength?: number;
    errorType?: string;
    exceptionType?: string;
    exceptionMessage?: string;
    resendCount?: number;
  }): void {
    // OpenTelemetry error.type: the error, or the status code of an HTTP error status. Not set on success.
    const errorType =
      parameters.errorType ??
      (parameters.statusCode !== undefined && parameters.statusCode >= 400
        ? String(parameters.statusCode)
        : undefined);

    // Fields without a value are left out, otherwise the message text would have "key=undefined"
    const fields = omitBy(
      {
        [WIDE_CONTEXT.TRACE_ID]: this._traceId,
        [WIDE_CONTEXT.CONTEXT]: this._context,
        [WIDE_CONTEXT.HTTP_KEYS.URL]: this._url,
        [WIDE_CONTEXT.HTTP_KEYS.URL_TEMPLATE]: this._urlTemplate,
        [WIDE_CONTEXT.ERROR_TYPE]: errorType,
        [WIDE_CONTEXT.EXCEPTION_TYPE]: parameters.exceptionType,
        [WIDE_CONTEXT.EXCEPTION_MESSAGE]: parameters.exceptionMessage,
        [WIDE_CONTEXT.HTTP_KEYS.STATUS_CODE]: parameters.statusCode,
        [WIDE_CONTEXT.HTTP_KEYS.DURATION]:
          (parameters.endTime - this._startTime) / 1000,
        [WIDE_CONTEXT.HTTP_KEYS.CONTENT_LENGTH]: parameters.contentLength,
        // OpenTelemetry: set if and only if the request was retried
        [WIDE_CONTEXT.HTTP_KEYS.RESEND_COUNT]:
          parameters.resendCount || undefined,
        // Outcome of this attempt. The last attempt of a request tells the outcome of the request.
        [WIDE_CONTEXT.OUTCOME.KEY]:
          errorType === undefined
            ? WIDE_CONTEXT.OUTCOME.VALUE_SUCCESS
            : WIDE_CONTEXT.OUTCOME.VALUE_ERROR,
      },
      isUndefined,
    );

    logger.info({ method: METHOD, ...fields });
  }
}
