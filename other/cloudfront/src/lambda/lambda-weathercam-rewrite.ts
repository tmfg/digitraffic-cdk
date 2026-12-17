import type {
  CloudFrontRequest,
  CloudFrontRequestHandler,
  CloudFrontResultResponse,
} from "aws-lambda";
import { createAndLogError } from "./header-util.js";

const domainName = "EXT_DOMAIN_NAME";
const hostName = "EXT_HOST_NAME";

const hostHeader = [{ key: "host", value: hostName }];
const sslProtocols = ["TLSv1", "TLSv1.1"];

const IMAGE_PATH = /^\/C[0-9]{7}\.jpg$/;
const NOT_FOUND_RESPONSE: CloudFrontResultResponse = {
  status: "404",
  statusDescription: "Not Found",
};

/*
    This is a edge lambda that should be run at cloudfront at origin request event.
    It checks for querystring and if it exists, it will rewrite the request origin
    to new domain with new hostname(use this as InlineCode and replace EXT_DOMAIN_NAME and EXT_HOST_NAME).

    Also replace EXT_VERSION with timestamp to change code when deploying.  You can't make new lambda version
    if the code does not change.

    Example:
    https://origin-address/C1234567.jpg -> no changes, send request to that origin
    https://origin-address/C1234567.jpg?versionId=123 -> send request to new origin http://DOMAIN_NAME/C1234567.jpg?versionId=123
    Any other path (for example C1234567-versions.jpg), with or without querystring -> 404
 */
export const handler: CloudFrontRequestHandler = async (event) => {
  const records = event.Records;

  if (records) {
    const record = records[0];
    if (!record) {
      throw createAndLogError(
        "lambda-redirect.handler",
        "Records did not have a record",
      );
    }

    const request: CloudFrontRequest = record.cf.request;

    // Only current image paths (C1234567.jpg) are allowed. Older versions are requested as
    // C1234567.jpg?versionId=..., which the webapp checks. No direct access to history files (C1234567-versions.jpg).
    if (!IMAGE_PATH.test(request.uri)) {
      return NOT_FOUND_RESPONSE;
    }

    const { querystring } = request;

    if (querystring.length > 0) {
      request.origin = {
        custom: {
          domainName,
          port: 80,
          protocol: "http",
          path: "",
          sslProtocols,
          readTimeout: 5,
          keepaliveTimeout: 5,
          customHeaders: {},
        },
      };

      // biome-ignore lint/complexity/useLiteralKeys: Index signature properties must use bracket notation
      request.headers["host"] = hostHeader;
    }

    // If nothing matches, return request unchanged
    return request;
  } else {
    throw createAndLogError(
      "lambda-redirect.handler",
      "Event did not have records",
    );
  }
};
