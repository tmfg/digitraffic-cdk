export const WIDE_CONTEXT = {
  METHOD: "method",
  TRACE_ID: "customTrace_id",
  CONTEXT: "context",
  DURATION: "duration",

  /**
   * TODO: Rename to OpenTelemetry error.type.
   * OpenSearch turns dotted keys into objects, which fails while the same index has a text field named error:
   * DtLogger wrote the error text there before exception.message, and apps log customError.
   * Rename once no app writes the error field and the old indices are gone.
   */
  ERROR_TYPE: "customError_type",
  /** OpenTelemetry exception.type */
  EXCEPTION_TYPE: "customException.type",
  /** OpenTelemetry exception.message */
  EXCEPTION_MESSAGE: "customException.message",

  HTTP_KEYS: {
    /**
     * TODO: Rename to OpenTelemetry url.full.
     * OpenSearch turns dotted keys into objects, which fails while the same index has a text field named url:
     * apps log customUrl as text. Rename once no app writes the url field and the old indices are gone.
     */
    URL: "customUrl_full",
    /** TODO: Rename to OpenTelemetry url.template. Same reason as in URL. */
    URL_TEMPLATE: "customUrl_template",

    DURATION: "customHttp.client.request.duration",
    STATUS_CODE: "customHttp.response.status_code",
    CONTENT_LENGTH: "customHttp.response.body.size",
    /** OpenTelemetry http.request.resend_count: 1 for the first retry etc., not set for the first attempt */
    RESEND_COUNT: "customHttp.request.resend_count",
  } as const,

  OUTCOME: {
    KEY: "customOutcome",
    VALUE_SUCCESS: "success",
    VALUE_ERROR: "error",
  } as const,

  DB_MAINTENANCE: {
    KEY_CLEANUP: "customMaintenance.db.cleanup.enabled",
    KEY_TABLENAME: "customMaintenance.db.table.name",
    KEY_DELETED_COUNT: "customMaintenance.db.cleanup.deleted.count",
    KEY_BATCH_SIZE: "customMaintenance.db.cleanup.batch.size",
  } as const,
} as const;
