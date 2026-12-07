import { describe, expect, test } from "vitest";
import { createMySqlConnectionOptions } from "../../adapters/driven/mysql/mysql-connection-options.js";

const connectionConfig = {
  host: "localhost",
  user: "test",
  password: "test",
  database: "test",
};

describe("createMySqlConnectionOptions", () => {
  test("enables CA and hostname verification when TLS is required", () => {
    const options = createMySqlConnectionOptions({
      ...connectionConfig,
      tls: true,
    });

    expect(options.ssl).toMatchObject({
      ca: expect.any(Array),
      verifyIdentity: true,
    });
  });

  test("does not enable TLS for local integration tests", () => {
    const options = createMySqlConnectionOptions({
      ...connectionConfig,
      tls: false,
    });

    expect(options.ssl).toBeUndefined();
  });
});
