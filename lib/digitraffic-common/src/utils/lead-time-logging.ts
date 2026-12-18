import type { CustomParams } from "../aws/runtime/logging/dt-logger.js";
import { logger } from "../aws/runtime/logging/dt-logger-default.js";

export interface LeadTimeLogging {
  readonly target: string;
  readonly leadTimeMs?: number;
  readonly processTimeMs?: number;

  readonly extraFields?: CustomParams;
}

/**
 * - lead_time: from the source system's update time to processing the update
 * - process_time: from receiving the update to processing it
 * - mqtt_time: from the source system's update time to publishing the update to MQTT
 * - cpo_delay: from the source system's update time to receiving the update
 * - mqtt_queue_time: from sending updates to the MQTT queue to publishing them to MQTT
 *
 * Underscores are used instead of hyphens, as OpenSearch splits text fields into words at hyphens.
 */
export type LeadTimeType =
  | "lead_time"
  | "process_time"
  | "mqtt_time"
  | "cpo_delay"
  | "mqtt_queue_time";

export function logLeadTime(
  name: LeadTimeType,
  target: string,
  tookMs: number,
  extraFields?: CustomParams,
): void {
  const method = "LeadTimeLogging.logLeadTime";

  try {
    logger.info({
      ...(extraFields ?? {}),
      method,
      customLeadTime: true,
      customName: name,
      customTarget: target,
      // TODO: Pass duration in seconds instead once the OpenSearch monitors and dashboards use duration
      // (DtLogger writes it from tookMs).
      tookMs,
    });
  } catch (error) {
    logger.error({
      method,
      message: "Error logging lead time",
      error,
    });
  }
}

function isSafe(value?: number): value is number {
  return Number.isSafeInteger(value);
}

export function logLeadTimes(ptl: LeadTimeLogging): void {
  if (isSafe(ptl.leadTimeMs)) {
    logLeadTime("lead_time", ptl.target, ptl.leadTimeMs, ptl.extraFields);
  }

  if (isSafe(ptl.processTimeMs)) {
    logLeadTime("process_time", ptl.target, ptl.processTimeMs, ptl.extraFields);
  }
}
