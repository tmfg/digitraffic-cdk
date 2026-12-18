import type { ObjectCannedACL, S3Client } from "@aws-sdk/client-s3";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import type { NodeJsRuntimeStreamingBlobPayloadInputTypes } from "@smithy/types";
import { compressBuffer } from "../../utils/base64.js";
import { logger } from "./logging/dt-logger-default.js";

/**
 * Upload an object to S3. Throws if the upload fails.
 *
 * @param compress If true, gzip the body and set Content-Encoding: gzip, so that for example CloudFront
 * serves it compressed regardless of its size. A stream body cannot be compressed.
 */
export async function uploadToS3(
  s3: S3Client,
  bucketName: string,
  body: NodeJsRuntimeStreamingBlobPayloadInputTypes,
  objectName: string,
  cannedAcl?: ObjectCannedACL,
  contentType?: string,
  compress: boolean = false,
): Promise<void> {
  try {
    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: objectName,
      Body: compress ? compressBody(body) : body,
      ACL: cannedAcl,
      ContentType: contentType,
      ContentEncoding: compress ? "gzip" : undefined,
    });
    await s3.send(command);
  } catch (error) {
    logger.error({
      method: "s3.uploadToS3",
      message: `upload of ${objectName} to bucket ${bucketName} failed`,
      error,
    });
    throw error;
  }
}

function compressBody(
  body: NodeJsRuntimeStreamingBlobPayloadInputTypes,
): Buffer {
  if (typeof body === "string") {
    return compressBuffer(Buffer.from(body, "utf8"));
  }
  if (body instanceof Uint8Array) {
    if (Buffer.isBuffer(body)) {
      return compressBuffer(body);
    }
    return compressBuffer(
      Buffer.from(body.buffer, body.byteOffset, body.byteLength),
    );
  }
  throw new Error("Only string, Buffer or Uint8Array body can be compressed");
}
