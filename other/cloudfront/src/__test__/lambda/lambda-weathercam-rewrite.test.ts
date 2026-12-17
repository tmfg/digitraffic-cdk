import { expect, test } from "vitest";
import { handler } from "../../lambda/lambda-weathercam-rewrite.js";
import { expectRequest, requestHandlerCall } from "./request-util.js";

test("without version", async () => {
  const cb = await requestHandlerCall(handler, {
    uri: "/C1234567.jpg",
    method: "GET",
    querystring: "",
    headers: {},
  });

  expectRequest(cb, {
    method: "GET",
    uri: "/C1234567.jpg",
    headers: {
      host: false,
    },
  });
});

test("with version", async () => {
  const cb = await requestHandlerCall(handler, {
    uri: "/C1234567.jpg",
    method: "GET",
    querystring: "versionId=123",
    headers: {},
  });

  expectRequest(cb, {
    method: "GET",
    uri: "/C1234567.jpg",
    querystring: "versionId=123",
    headers: {
      host: "EXT_HOST_NAME",
    },
  });
});

const blockedPathCases: { querystring: string; uri: string }[] = [
  { querystring: "", uri: "/C1234567-versions.jpg" },
  { querystring: "thumbnail=true", uri: "/C1234567-versions.jpg" },
  { querystring: "versionId=123", uri: "/C1234567-versions.jpg" },
  { querystring: "", uri: "/C1234567-VERSIONS.JPG" },
  { querystring: "", uri: "/C1234567.png" },
  { querystring: "", uri: "/C123456.jpg" },
  { querystring: "", uri: "/C12345678.jpg" },
  { querystring: "", uri: "/c1234567.jpg" },
  { querystring: "", uri: "/C123456A.jpg" },
  { querystring: "", uri: "/folder/C1234567.jpg" },
  { querystring: "", uri: "/other.txt" },
  { querystring: "", uri: "/" },
];

for (const { querystring, uri } of blockedPathCases) {
  test(`invalid image path returns 404: ${uri}?${querystring}`, async () => {
    const result = await requestHandlerCall(handler, {
      uri,
      method: "GET",
      querystring,
      headers: {},
    });

    expect(result).toMatchObject({ status: "404" });
    expect(result).not.toHaveProperty("origin");
  });
}
