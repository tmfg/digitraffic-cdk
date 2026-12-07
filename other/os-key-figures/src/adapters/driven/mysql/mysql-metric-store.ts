import type { Connection } from "mysql2/promise";
import mysql from "mysql2/promise";
import { MetricStoreError } from "../../../domain/errors/collection-error.js";
import type { CollectedMetric } from "../../../domain/types/collected-metric.js";
import type { ForPersistingMetrics } from "../../../ports/driven/for-persisting-metrics.js";
import type { MySqlConnectionConfig } from "./mysql-connection-options.js";
import { createMySqlConnectionOptions } from "./mysql-connection-options.js";

const KEY_FIGURES_TABLE_NAME = "key_figures";
const DUPLICATES_TABLE_NAME = "duplicates";

/**
 * Configuration for the MySQL metric store.
 */
export type MySqlMetricStoreConfig = MySqlConnectionConfig;

/**
 * MySqlMetricStore implements ForPersistingMetrics using MySQL as the storage backend.
 */
export class MySqlMetricStore implements ForPersistingMetrics {
  private readonly connectionOptions: ReturnType<
    typeof createMySqlConnectionOptions
  >;
  private connectionPromise?: Promise<Connection>;

  constructor(config: MySqlMetricStoreConfig) {
    this.connectionOptions = createMySqlConnectionOptions(config);
  }

  async persist(metrics: CollectedMetric[]): Promise<void> {
    if (metrics.length === 0 || !metrics[0]) {
      return;
    }

    const firstMetric = metrics[0];
    const startDate = firstMetric.period.from;
    const existingRows = await this.existsForPeriod(
      firstMetric.scope.storageTag,
      firstMetric.definition.name,
      startDate,
    );

    const tableName = existingRows
      ? DUPLICATES_TABLE_NAME
      : KEY_FIGURES_TABLE_NAME;

    if (existingRows) {
      // Drop and recreate duplicates table for duplicate data
      await this.execute("DROP TABLE IF EXISTS ??", [DUPLICATES_TABLE_NAME]);
      await this.createTable(DUPLICATES_TABLE_NAME);
    }

    for (const metric of metrics) {
      await this.insertMetric(metric, tableName);
    }
  }

  async existsForPeriod(
    storageTag: string,
    name: string,
    from: Date,
  ): Promise<boolean> {
    const fromDateStr = from.toISOString().substring(0, 10);
    const rows = await this.query<{ count: number }[]>(
      "SELECT COUNT(*) as count FROM ?? WHERE `from` = ? AND `name` = ? AND `filter` = ?",
      [KEY_FIGURES_TABLE_NAME, fromDateStr, name, storageTag],
    );
    return (rows[0]?.count ?? 0) > 0;
  }

  async ensureSchema(): Promise<void> {
    const tables = await this.query<Record<string, unknown>[]>("SHOW TABLES");
    if (tables.length === 0) {
      await this.createTable(KEY_FIGURES_TABLE_NAME);
      await this.createIndex(KEY_FIGURES_TABLE_NAME);
    }
  }

  private async insertMetric(
    metric: CollectedMetric,
    tableName: string,
  ): Promise<void> {
    const fromDateStr = metric.period.from.toISOString().substring(0, 10);
    const toDateStr = metric.period.to.toISOString().substring(0, 10);
    const valueJson = JSON.stringify(metric.value);
    // Use sourceQuery if available, otherwise empty string for backward compatibility
    const queryStr = metric.sourceQuery ?? "";

    await this.execute(
      "INSERT INTO ?? (`from`, `to`, `query`, `value`, `name`, `filter`) VALUES (?, ?, ?, ?, ?, ?)",
      [
        tableName,
        fromDateStr,
        toDateStr,
        queryStr,
        valueJson,
        metric.definition.name,
        metric.scope.storageTag,
      ],
    );
  }

  private async createTable(tableName: string): Promise<void> {
    await this.execute(
      "CREATE TABLE ?? (`id` INT UNSIGNED NOT NULL AUTO_INCREMENT, `from` DATE NOT NULL, `to` DATE NOT NULL, `name` VARCHAR(100) NOT NULL, `filter` VARCHAR(1000) NOT NULL, `query` VARCHAR(1000) NOT NULL, `value` JSON NOT NULL, PRIMARY KEY (`id`))",
      [tableName],
    );
  }

  private async createIndex(tableName: string): Promise<void> {
    // Use prefix length for filter column to avoid exceeding max key length (3072 bytes)
    await this.execute(
      "CREATE INDEX filter_name_date ON ?? (`filter`(255), `name`, `from`, `to`)",
      [tableName],
    );
  }

  private async query<T>(sql: string, values?: unknown[]): Promise<T> {
    try {
      const connection = await this.getConnection();
      const [rows] = await connection.query(sql, values);
      return rows as T;
    } catch (error) {
      throw this.createStoreError("query", sql, values, error);
    }
  }

  private async execute(sql: string, values?: unknown[]): Promise<void> {
    try {
      const connection = await this.getConnection();
      await connection.query(sql, values);
    } catch (error) {
      throw this.createStoreError("execute", sql, values, error);
    }
  }

  private async getConnection(): Promise<Connection> {
    let pendingConnection = this.connectionPromise;
    if (!pendingConnection) {
      pendingConnection = mysql.createConnection(this.connectionOptions);
      this.connectionPromise = pendingConnection;
    }

    try {
      return await pendingConnection;
    } catch (error) {
      if (this.connectionPromise === pendingConnection) {
        this.connectionPromise = undefined;
      }
      throw error;
    }
  }

  private createStoreError(
    operation: "query" | "execute",
    sql: string,
    values: unknown[] | undefined,
    error: unknown,
  ): MetricStoreError {
    const cause = error instanceof Error ? error : new Error(String(error));
    const operationLabel = operation === "query" ? "Query" : "Execute";
    return new MetricStoreError(`${operationLabel} failed: ${cause.message}`, {
      cause,
      operation,
      inputValues: { sql, values },
    });
  }

  /**
   * Close the database connection.
   */
  close(): Promise<void> {
    const pendingConnection = this.connectionPromise;
    if (!pendingConnection) {
      return Promise.resolve();
    }
    return pendingConnection.then((connection) => connection.end());
  }
}
