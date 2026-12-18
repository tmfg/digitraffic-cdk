import { describe, expect, test } from "vitest";
import { createMySqlConnectionOptions } from "../../adapters/driven/mysql/mysql-connection-options.js";

const connectionConfig = {
  user: "test",
  password: "test",
  database: "test",
};

describe("createMySqlConnectionOptions", () => {
  test("verifies the AWS RDS CA and host name for remote databases", () => {
    const options = createMySqlConnectionOptions({
      ...connectionConfig,
      host: "db.example.com",
    });

    expect(options.ssl).toMatchObject({
      ca: expect.any(Array),
      verifyIdentity: true,
    });
  });

  test("uses TLS without certificate verification for the local test database", () => {
    const options = createMySqlConnectionOptions({
      ...connectionConfig,
      host: "localhost",
    });

    expect(options.ssl).toEqual({ rejectUnauthorized: false });
  });
});
