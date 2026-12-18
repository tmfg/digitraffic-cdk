import { expect, test, vi } from "vitest";
import { initMysqlDbConnection } from "../../util/database.js";

const { createPool } = vi.hoisted(() => ({
  createPool: vi.fn(() => ({
    end: vi.fn(),
    getConnection: vi.fn(),
  })),
}));

vi.mock("mysql2/promise.js", () => ({ createPool }));

test("uses TLS without certificate verification for the local test database", async () => {
  // biome-ignore lint/complexity/useLiteralKeys: Comes from indexed property
  process.env["DB_URI"] = "localhost";
  await initMysqlDbConnection();

  expect(createPool).toHaveBeenLastCalledWith(
    expect.objectContaining({ ssl: { rejectUnauthorized: false } }),
  );
});

test("connects to remote MySQL with TLS and AWS RDS CA", async () => {
  // biome-ignore lint/complexity/useLiteralKeys: Comes from indexed property
  process.env["DB_URI"] = "db.example.com";
  await initMysqlDbConnection();

  expect(createPool).toHaveBeenLastCalledWith(
    expect.objectContaining({
      ssl: {
        ca: expect.any(Array),
      },
    }),
  );
});
