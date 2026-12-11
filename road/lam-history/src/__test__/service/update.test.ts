import { PutObjectCommand, S3 } from "@aws-sdk/client-s3";
import ky from "ky";
import { afterEach, describe, expect, test, vi } from "vitest";
import { handleMetadataUpdate } from "../../service/update.js";

describe("update", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("handleMetadataUpdate stores file as json", async () => {
    vi.spyOn(ky, "get").mockReturnValue({
      status: 200,
      text: () => Promise.resolve('{"pisteet":[]}'),
    } as unknown as ReturnType<typeof ky.get>);
    const sendSpy = vi.spyOn(S3.prototype, "send").mockResolvedValue(undefined);

    await handleMetadataUpdate(
      "https://example.com/pisteet",
      "apikey",
      "bucket",
      "pisteet.json",
    );

    const command = sendSpy.mock.calls[0]?.[0] as PutObjectCommand;
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: "bucket",
      Key: "pisteet.json",
      Body: '{"pisteet":[]}',
      ContentType: "application/json",
    });
  });
});
