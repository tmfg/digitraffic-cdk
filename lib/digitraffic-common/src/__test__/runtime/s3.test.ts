import { Readable } from "node:stream";
import { gunzipSync } from "node:zlib";
import type { PutObjectCommandInput, S3Client } from "@aws-sdk/client-s3";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, test, vi } from "vitest";
import { logger } from "../../aws/runtime/logging/dt-logger-default.js";
import { uploadToS3 } from "../../aws/runtime/s3.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function createS3Mock(send: () => Promise<unknown> = () => Promise.resolve()) {
  const sendMock = vi.fn(send);
  return { s3: { send: sendMock } as unknown as S3Client, sendMock };
}

function sentInput(sendMock: ReturnType<typeof vi.fn>): PutObjectCommandInput {
  const command = sendMock.mock.calls[0]?.[0];
  expect(command).toBeInstanceOf(PutObjectCommand);
  return (command as PutObjectCommand).input;
}

describe("uploadToS3", () => {
  const json = JSON.stringify({ value: "ä".repeat(1000) });

  test("uploads body as is by default", async () => {
    const { s3, sendMock } = createS3Mock();

    await uploadToS3(s3, "bucket", json, "key", undefined, "application/json");

    const input = sentInput(sendMock);
    expect(input.Body).toBe(json);
    expect(input.ContentEncoding).toBeUndefined();
    expect(input.ContentType).toBe("application/json");
  });

  test("gzips string body when compress is true", async () => {
    const { s3, sendMock } = createS3Mock();

    await uploadToS3(
      s3,
      "bucket",
      json,
      "key",
      undefined,
      "application/json",
      true,
    );

    const input = sentInput(sendMock);
    expect(input.ContentEncoding).toBe("gzip");
    expect(input.ContentType).toBe("application/json");
    expect(gunzipSync(input.Body as Buffer).toString("utf8")).toBe(json);
  });

  test("gzips Uint8Array body when compress is true", async () => {
    const { s3, sendMock } = createS3Mock();
    const encoded = new TextEncoder().encode(`x${json}y`);
    const bytes = encoded.subarray(1, encoded.length - 1);

    await uploadToS3(s3, "bucket", bytes, "key", undefined, undefined, true);

    const input = sentInput(sendMock);
    expect(input.ContentEncoding).toBe("gzip");
    expect(gunzipSync(input.Body as Buffer).toString("utf8")).toBe(json);
  });

  test("logs and throws when compressing a stream body", async () => {
    const { s3, sendMock } = createS3Mock();
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

    await expect(
      uploadToS3(
        s3,
        "bucket",
        Readable.from([json]),
        "key",
        undefined,
        undefined,
        true,
      ),
    ).rejects.toThrow("can be compressed");
    expect(sendMock).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ method: "s3.uploadToS3" }),
    );
  });

  test("logs and throws when upload fails", async () => {
    const uploadError = new Error("S3 down");
    const { s3 } = createS3Mock(() => Promise.reject(uploadError));
    const errorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

    await expect(uploadToS3(s3, "bucket", json, "key")).rejects.toBe(
      uploadError,
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ method: "s3.uploadToS3", error: uploadError }),
    );
  });
});
