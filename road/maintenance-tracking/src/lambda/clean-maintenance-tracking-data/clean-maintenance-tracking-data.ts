import { logger } from "@digitraffic/common/dist/aws/runtime/logging/dt-logger-default";
import { ProxyHolder } from "@digitraffic/common/dist/aws/runtime/secrets/proxy-holder";
import type { Handler } from "aws-lambda";
import { cleanMaintenanceTrackingData } from "../../service/maintenance-tracking.js";

const proxyHolder = ProxyHolder.create();

export const handler: Handler = async (): Promise<void> => {
  const start = Date.now();
  try {
    await proxyHolder.setCredentials();
    logger.debug(
      `method=MaintenanceTracking.cleanMaintenanceTrackingData start`,
    );
    await cleanMaintenanceTrackingData(26); // Just to be sure 24h history is available
  } catch (error) {
    logger.error({
      method: "MaintenanceTracking.cleanMaintenanceTrackingData",
      message: "failed",
      tookMs: Date.now() - start,
      error,
    });
    throw error;
  } finally {
    logger.info({
      method: "MaintenanceTracking.cleanMaintenanceTrackingData",
      tookMs: Date.now() - start,
    });
  }
};
