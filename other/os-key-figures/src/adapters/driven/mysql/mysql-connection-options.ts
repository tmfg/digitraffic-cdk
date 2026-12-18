import awsSslProfiles from "aws-ssl-profiles";
import type { ConnectionOptions } from "mysql2";

export interface MySqlConnectionConfig {
  readonly host: string;
  readonly port?: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
}

/**
 * Creates mysql2 connection options. Connections always use TLS. For Aurora the
 * server certificate and host name are verified against the AWS RDS CA
 * certificates from aws-ssl-profiles. The local test database (localhost) uses
 * a self-signed certificate, so its certificate is not verified.
 */
export function createMySqlConnectionOptions(
  config: MySqlConnectionConfig,
): ConnectionOptions {
  return {
    ...config,
    ssl:
      config.host === "localhost"
        ? { rejectUnauthorized: false }
        : { ca: awsSslProfiles.ca, verifyIdentity: true },
  };
}
