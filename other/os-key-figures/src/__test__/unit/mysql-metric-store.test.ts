import { beforeEach, describe, expect, test, vi } from "vitest";

const mysql = vi.hoisted(() => ({
  createConnection: vi.fn(),
}));

vi.mock("mysql2/promise", () => ({
  default: mysql,
}));

import { MySqlMetricStore } from "../../adapters/driven/mysql/mysql-metric-store.js";

describe("MySqlMetricStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("opens the connection on first query and propagates connection errors", async () => {
    const connectionError = new Error("Unable to connect");
    mysql.createConnection.mockRejectedValue(connectionError);
    const store = new MySqlMetricStore({
      host: "localhost",
      user: "test",
      password: "test",
      database: "test",
      tls: false,
    });

    expect(mysql.createConnection).not.toHaveBeenCalled();

    await expect(store.ensureSchema()).rejects.toMatchObject({
      name: "MetricStoreError",
      operation: "query",
      cause: connectionError,
    });
    await expect(store.close()).resolves.toBeUndefined();
    expect(mysql.createConnection).toHaveBeenCalledOnce();
  });
});
