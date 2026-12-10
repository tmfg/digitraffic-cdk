import { logger } from "@digitraffic/common/dist/aws/runtime/logging/dt-logger-default";
import { getEnvVariable } from "@digitraffic/common/dist/utils/utils";
import awsSslProfiles from "aws-ssl-profiles";
import type { Connection, Pool } from "mysql2/promise.js";
import { createPool } from "mysql2/promise.js";
import { getFromEnvOrSecret } from "./secret.js";
import { getTraceFields, runWithChildSpan } from "./tracing.js";

interface MysqlOpts {
  host: string;
  user: string;
  password: string;
  database: string;
}

/** Lambda environment variable names */
export enum DatabaseEnvironmentKeys {
  DB_URI = "DB_URI",
  DB_RO_URI = "DB_RO_URI",
  DB_APPLICATION = "DB_APPLICATION",
}

/** Keys in the RDS secret (Secrets Manager) */
enum RdsSecretKeys {
  DB_USERNAME = "username",
  DB_PASSWORD = "password",
}

const pool = await initMysqlDbConnection();

export async function end(): Promise<void> {
  await pool.end();
}

export async function inTransaction(
  fn: (conn: Connection) => Promise<void>,
): Promise<void> {
  return runWithChildSpan(async () => {
    const start = Date.now();
    const conn = await pool.getConnection();

    logger.info({
      ...getTraceFields(),
      method: "database.inTransaction",
      customEvent: "transaction_started",
    });

    await conn.beginTransaction();
    try {
      await fn(conn);
      await conn.commit();

      logger.info({
        ...getTraceFields(),
        method: "database.inTransaction",
        customEvent: "transaction_committed",
        customDurationMs: Date.now() - start,
      });
    } catch (error) {
      await conn.rollback();

      logger.error({
        ...getTraceFields(),
        method: "database.inTransaction",
        customEvent: "transaction_rolled_back",
        customDurationMs: Date.now() - start,
        error,
      });

      return Promise.reject(error);
    } finally {
      conn.release();

      logger.debug({
        ...getTraceFields(),
        method: "database.inTransaction",
        customEvent: "connection_released",
        customTotalDurationMs: Date.now() - start,
      });
    }
    return Promise.resolve();
  });
}

export async function inDatabase<T>(
  fn: (conn: Connection) => Promise<T>,
): Promise<T> {
  const conn = await pool.getConnection();
  const result = await fn(conn);
  conn.release();
  return result;
}

export async function getOpts(): Promise<MysqlOpts> {
  const secretId = getEnvVariable("SECRET_ID");
  return {
    host: await getFromEnvOrSecret(DatabaseEnvironmentKeys.DB_URI, secretId),
    user: await getFromEnvOrSecret(RdsSecretKeys.DB_USERNAME, secretId),
    password: await getFromEnvOrSecret(RdsSecretKeys.DB_PASSWORD, secretId),
    database: await getFromEnvOrSecret(
      DatabaseEnvironmentKeys.DB_APPLICATION,
      secretId,
    ),
  };
}

export async function initMysqlDbConnection(): Promise<Pool> {
  const { host, user, password, database }: MysqlOpts = await getOpts();

  return createPool({
    host,
    user,
    password,
    database,
    // Remote: verifies the AWS RDS CA but not the hostname, because DB_URI can
    // be a private DNS name that is not in the RDS server certificate.
    // Local: the test database uses a self-signed certificate.
    ssl:
      host === "localhost"
        ? { rejectUnauthorized: false }
        : { ca: awsSslProfiles.ca },
    waitForConnections: true,
    connectionLimit: 10,
    maxIdle: 10, // max idle connections, the default value is the same as `connectionLimit`
    idleTimeout: 60000, // idle connections timeout, in milliseconds, the default value 60000
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    namedPlaceholders: true,
  });
}
