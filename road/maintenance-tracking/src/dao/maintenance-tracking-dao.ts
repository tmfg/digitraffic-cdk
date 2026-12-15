import { logger } from "@digitraffic/common/dist/aws/runtime/logging/dt-logger-default";
import type { DTDatabase } from "@digitraffic/common/dist/database/database";
import { default as pgPromise } from "pg-promise";
import type { DbNumberId } from "../model/db-data.js";

export enum Status {
  UNHANDLED = "UNHANDLED",
  HANDLED = "HANDLED",
  ERROR = "ERROR",
}

export interface DbObservationData {
  readonly id?: bigint;
  readonly observationTime: Date;
  readonly sendingTime: Date;
  readonly json: string;
  readonly harjaWorkmachineId: number;
  readonly harjaContractId: number;
  readonly sendingSystem: string;
  readonly status: Status;
  readonly hash: string;
  readonly s3Uri: string;
}

const UPSERT_MAINTENANCE_TRACKING_OBSERVATION_DATA_SQL = `
    INSERT INTO MAINTENANCE_TRACKING_OBSERVATION_DATA(id,
                                                      observation_time,
                                                      sending_time,
                                                      json,
                                                      harja_workmachine_id,
                                                      harja_contract_id,
                                                      sending_system,
                                                      status,
                                                      hash,
                                                      s3_uri)
    VALUES (NEXTVAL('SEQ_MAINTENANCE_TRACKING_OBSERVATION_DATA'),
            $(observationTime),
            $(sendingTime),
            $(json),
            $(harjaWorkmachineId),
            $(harjaContractId),
            $(sendingSystem),
            $(status),
            $(hash),
            $(s3Uri))
    ON CONFLICT(hash) DO NOTHING
    RETURNING id
`;

export function insertMaintenanceTrackingObservationData(
  db: DTDatabase,
  observations: DbObservationData[],
): Promise<(DbNumberId | undefined)[]> {
  return db.tx(async (t) => {
    // Sequential awaits: t.batch over pre-invoked queries runs them
    // concurrently on one connection, triggering the pg deprecation warning.
    const results: (DbNumberId | undefined)[] = [];
    for (const observation of observations) {
      const result = await t.oneOrNone<DbNumberId | undefined>(
        UPSERT_MAINTENANCE_TRACKING_OBSERVATION_DATA_SQL,
        observation,
      );
      results.push(result === null ? undefined : result);
    }
    return results;
  });
}

const PS_CLEAR_PREVIOUS_MAINTENANCE_TRACKING_ID_OLDER_THAN_HOURS =
  new pgPromise.PreparedStatement({
    name: "PS_CLEAR_PREVIOUS_MAINTENANCE_TRACKING_ID_OLDER_THAN_HOURS",
    text: `
        UPDATE maintenance_tracking
        SET previous_tracking_id = NULL
        WHERE end_time < (now() - $1 * INTERVAL '1 hour')
          AND previous_tracking_id IS NOT NULL
`,
  });

const PS_DELETE_MAINTENANCE_TRACKINGS_OLDER_THAN_HOURS =
  new pgPromise.PreparedStatement({
    name: "PS_DELETE_MAINTENANCE_TRACKINGS_OLDER_THAN_HOURS",
    text: `
        WITH domain_latest AS MATERIALIZED (
            SELECT tracking_domain.name AS domain,
                   (SELECT max(latest_tracking.created)
                    FROM maintenance_tracking latest_tracking
                    WHERE latest_tracking.domain = tracking_domain.name) AS latest_created
            FROM maintenance_tracking_domain tracking_domain
        ), deleted AS (
            DELETE
            FROM maintenance_tracking
            WHERE id IN (
                SELECT tgt.id
                FROM maintenance_tracking tgt
                JOIN domain_latest ON domain_latest.domain = tgt.domain
                WHERE tgt.end_time < (now() - $1 * INTERVAL '1 hour')
                  -- Delete only if there is no reference from later tracking to this row
                  AND NOT EXISTS(SELECT NULL FROM maintenance_tracking t WHERE t.previous_tracking_id = tgt.id)
                  -- Delete only, if there is at least one later tracking left to database. We need to leave at least one row/domain
                  -- to get last modified date for REST API. Comparing to the precalculated latest created per domain is
                  -- much cheaper than checking the existence of a later tracking for every row.
                  AND tgt.created < domain_latest.latest_created
                LIMIT $2
            )
            RETURNING id
        ) SELECT COUNT(*) AS count FROM deleted
`,
  });

/**
 * @returns number of deleted rows, at most maxToDelete
 */
export async function cleanMaintenanceTrackingData(
  db: DTDatabase,
  hoursToKeep: number,
  maxToDelete: number,
): Promise<number> {
  return await db.tx(async (t) => {
    // These should and must be run in given order https://github.com/vitaly-t/pg-promise/issues/307
    // Sequential awaits: a single connection can only run one query at a time;
    // t.batch over pre-invoked queries runs them concurrently (order not
    // guaranteed) and triggers the pg deprecation warning.
    try {
      await t.none(PS_CLEAR_PREVIOUS_MAINTENANCE_TRACKING_ID_OLDER_THAN_HOURS, [
        hoursToKeep,
      ]);
      const result = await t.one<{ count: string }>(
        PS_DELETE_MAINTENANCE_TRACKINGS_OLDER_THAN_HOURS,
        [hoursToKeep, maxToDelete],
      );
      return parseInt(result.count, 10);
    } catch (error) {
      logger.error({
        method: "MaintenanceTrackingDao.cleanMaintenanceTrackingData",
        message: "cleanup failed",
        error,
      });
      throw error;
    }
  });
}

const PS_GET_OLDEST_MAINTENANCE_TRACKING_HOURS =
  new pgPromise.PreparedStatement({
    name: "PS_GET_OLDEST_MAINTENANCE_TRACKING_HOURS",
    text: `
        select round(EXTRACT(EPOCH FROM (now() - min(end_time)))/60/60) AS hours
        from maintenance_tracking;
`,
  });

export function getOldestTrackingHours(db: DTDatabase): Promise<number> {
  return db
    .tx((t) => {
      return t.one(PS_GET_OLDEST_MAINTENANCE_TRACKING_HOURS);
    })
    .then((result: { hours: number }) => result.hours);
}

export function cloneObservationsWithoutJson(
  datas: DbObservationData[],
): DbObservationData[] {
  return datas.map((d: DbObservationData) => {
    return { ...d, json: "{...REMOVED...}" };
  });
}
