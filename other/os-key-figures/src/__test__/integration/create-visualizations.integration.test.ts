import type { Connection } from "mysql2/promise";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createMySqlConnectionOptions } from "../../adapters/driven/mysql/mysql-connection-options.js";
import type { KeyFigure } from "../../lambda/create-visualizations.js";
import { TEST_CONFIG } from "./setup.js";

describe("Integration Tests: CreateKeyFigureVisualizations", () => {
  let connection: Connection;

  beforeAll(async () => {
    connection = await mysql.createConnection(
      createMySqlConnectionOptions({ ...TEST_CONFIG.mysql, tls: false }),
    );
  });

  afterAll(async () => {
    await connection.end();
    vi.unstubAllEnvs();
  });

  async function importLambda(): Promise<
    typeof import("../../lambda/create-visualizations.js")
  > {
    // The Lambda reads these when the module is loaded
    vi.stubEnv("MYSQL_ENDPOINT", TEST_CONFIG.mysql.host);
    vi.stubEnv("MYSQL_USERNAME", TEST_CONFIG.mysql.user);
    vi.stubEnv("MYSQL_PASSWORD", TEST_CONFIG.mysql.password);
    vi.stubEnv("MYSQL_DATABASE", TEST_CONFIG.mysql.database);
    vi.stubEnv("BUCKET_NAME", "test-bucket");

    return await import("../../lambda/create-visualizations.js");
  }

  test("topDataToGraphData handles a JSON column read with mysql2", async () => {
    const { topDataToGraphData } = await importLambda();
    const [rows] = await connection.query(
      `SELECT CAST('{"1.2.3.4": 5, "5.6.7.8": 3}' AS JSON) AS value, DATE('2026-11-01') AS \`from\``,
    );

    expect(topDataToGraphData(rows as KeyFigure[])).toEqual([
      { key: "1.2.3.4", values: [[expect.any(Date), 5]] },
      { key: "5.6.7.8", values: [[expect.any(Date), 3]] },
    ]);
  });

  test("topDataToGraphData handles a TEXT column read with mysql2", async () => {
    const { topDataToGraphData } = await importLambda();
    const [rows] = await connection.query(
      `SELECT CAST('{"1.2.3.4": 5, "5.6.7.8": 3}' AS CHAR) AS value, DATE('2026-11-01') AS \`from\``,
    );

    expect(topDataToGraphData(rows as KeyFigure[])).toEqual([
      { key: "1.2.3.4", values: [[expect.any(Date), 5]] },
      { key: "5.6.7.8", values: [[expect.any(Date), 3]] },
    ]);
  });
});
