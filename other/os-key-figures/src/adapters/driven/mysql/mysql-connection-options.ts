import awsSslProfiles from "aws-ssl-profiles";
import type { ConnectionOptions } from "mysql2";

export interface MySqlConnectionConfig {
  readonly host: string;
  readonly port?: number;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  /** Use TLS for Aurora. Set to false only for the local test database. */
  readonly tls: boolean;
}

/**
 * Creates mysql2 connection options. With TLS the server certificate and host
 * name are verified against the AWS RDS CA certificates from aws-ssl-profiles.
 */
export function createMySqlConnectionOptions(
  config: MySqlConnectionConfig,
): ConnectionOptions {
  const { tls, ...connectionConfig } = config;

  return {
    ...connectionConfig,
    ...(tls
      ? {
          ssl: {
            ca: awsSslProfiles.ca,
            verifyIdentity: true,
          },
        }
      : {}),
  };
}
