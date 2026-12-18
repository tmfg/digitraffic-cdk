# Digitraffic-common

This is a place for common utilities and classes that can be used in other cdk-projects.

## Setup

Initialize the project scripts by running the following command. This only needs to be done once, after cloning or
pulling the repository for the first time. It will install/reinstall lefthook git hooks.

```shell
pnpm run setup
```

After that approve esbuild:

```shell
pnpm approve-builds
```

And then run again the setup.

## How to build

Use `pnpm` to build the code i.e.

    pnpm install
    pnpm run build
    pnpm run test
    pnpm run test --test-path-pattern 'dt-logger.test'
    pnpm run test:watch
    pnpm run test:watch --test-path-pattern 'dt-logger.test'

Format code

    pnpm run format:package-json # Format package.json
    pnpm run format:check # Checks all files
    pnpm run format:check-staged # Checks stagged files
    pnpm run format:fix # Format all files
    pnpm run format:fix-staged # Formats stagged files

## Update deps

This project uses exact dependency versions (no semver ranges)
and has a 7-day cooldown defined in [.npmrc](.npmrc).

### Full update workflow

1. **Update all dependencies** (deps, peerDeps, and Node version in `.npmrc`):
   ```bash
   pnpm deps:update-all
   ```
   This updates `package.json`, `pnpm-lock.yaml`, and installs everything in one step — no separate `pnpm install`
   needed. What `pnpm deps:update-all` does:
    - Runs `pnpm up --latest` for all packages **except** those listed in
      `pnpm.updateConfig.ignoredPackages` in `package.json` (e.g. `typescript`, `@types/node`)
    - Updates all `peerDependencies` to latest (same exclusions apply)
    - Updates `.npmrc` `use-node-version` to the newest Node release that is older than `minimum-release-age` and
      matches `engines.node`

   See `scripts/update-deps-and-peers.ts` for implementation details.

   Also **update `packageManager` manually** — it is not touched by the script.
   Check the latest pnpm 10.x version (older than 7 days) at
   https://www.npmjs.com/package/pnpm?activeTab=versions and update `package.json`:
   ```json
   "packageManager": "pnpm@10.x.x"
   ```
   See [DEPENDENCY_OVERRIDES.md](./DEPENDENCY_OVERRIDES.md#4-pnpm-version-packagemanager-field) for details.

2. **Check for vulnerabilities:**
   ```bash
   pnpm audit
   ```
   If vulnerabilities are reported in transitive dependencies, add or update overrides in
   `package.json` and/or exclusions in `.npmrc`.

3. **Check if existing overrides can be removed** — check that every requested range excludes vulnerable versions,
   or that a safe direct pin satisfies all peer ranges when upstream packages list it only as a peer. A clean
   `pnpm audit` after removing the override is not enough on its own, because it only reflects the versions pnpm picked
   today. See [Removing an Existing Override](./DEPENDENCY_OVERRIDES.md#removing-an-existing-override) for the steps.

4. **Build and test:**
   ```bash
   pnpm run build
   pnpm run test
   ```

5. **Commit and open a pull request**

   Do the work on a feature branch so changes can be reviewed before merging.

6. **Publish a new version** — once the pull request is merged to master, publish so
   downstream projects pick up the changes (especially important for security fixes):
   ```bash
   ./scripts/publish.sh
   ```
   See [Publishing to npmjs.com](#publishing-to-npmjscom) below for details.

See [DEPENDENCY_OVERRIDES.md](./DEPENDENCY_OVERRIDES.md) for detailed instructions on adding, updating, and removing
overrides and `.npmrc` exclusions.

## Publishing to [npmjs.com](https://www.npmjs.com/)

See https://www.npmjs.com/package/@digitraffic/common

To publish using today's date as the version number:

```bash
./scripts/publish.sh
```

To publish with a specific version number:

```bash
./scripts/publish.sh 2026.8.6-1
```

## How to use

In package.json dependencies:

```
"dependencies": {
  "@digitraffic/common": "*",
}
```

In code:

```
import {DigitrafficStack, StackConfiguration} from "@digitraffic/common/dist/aws/infra/stack/stack";
```

### DigitrafficStack

If you extend your stack from DigitrafficStack you get many benefits:

- Secret, VPC, Sg & alarmTopics automatically
- Stack validation with StackCheckingAspect
- Easier configuration with StackConfiguration

If you do not need those things, you should not use DigitrafficStack.

### StackConfiguration

Commonly used parameters are predefined in `StackConfiguration`. Write the configuration for your environments once and reuse it across cdk-projects.

### StackCheckingAspect

Uses cdk aspects to do some sanity checking for your cdk stack:

- Stack naming check (Test/Prod in name)
- Function configuration (memory, timeout, runtime, reservedConcurrency)
- Tags, must have Solution tag defined
- S3 Buckets, no public access
- Api Gateway resource casing (kebabCase and snake_case)
- Queue encrypting
- LogGroup Retention

You can use StackCheckingAspect for any stack, DigitrafficStack does it automatically, but you can call it manually:

```
Aspects.of(this).add(StackCheckingAspect.create(this));
```

Any resource can be whitelisted by giving it as a parameter or in the StackConfiguration

### FunctionBuilder

FunctionBuilder allows you to make lambdas with alarms on memory usage and timeouts.

By default, the created function has access to database, but this can of course be controlled.

Creating lambda is easy:

```
const lambda = FunctionBuilder.create(stack, "get-metadata")
  .withTimeout(Duration.seconds(2))
  .build();
```

See the documentation for more information.

### Errors in logs

Pass the error object itself to `error`, not its message. When a log call at level INFO, WARN or ERROR is given an
`error`, `DtLogger` writes these fields (OpenTelemetry names):

| Field | Purpose and value |
| --- | --- |
| `error_type` | OpenTelemetry `error.type`: classifies the failure for grouping and alerting. Defaults to the name of an `Error` (e.g. `TypeError`), or `_OTHER` for other values. Can be set explicitly with `customError_type` (`WIDE_CONTEXT.ERROR_TYPE`) |
| `exception.type` | The name of the thrown `Error`. Missing when the value is not an `Error` |
| `exception.message` | The message of an `Error`, a string as is, other values as JSON. Values that JSON cannot write (e.g. a BigInt or a circular object) are written with Node `util.inspect` |
| `exception.stacktrace` | The given `stack`, otherwise the stack of an `Error` |

For a normal `Error`, `error_type` and `exception.type` have the same value. They differ when the failure is not an `Error`, when a custom `error_type` is supplied, or when an HTTP response status code is used as `error.type`.

The fields `error` and `stack` are no longer written, use `exception.message` and `exception.stacktrace` in log
searches and alarms instead. `error_type` will later be renamed to `error.type`, which can only be done when no
application writes the `error` field anymore.

```ts
logger.error({ method: "Mqtt.send", error });                                 // error_type=TypeError
logger.error({ method: "Mqtt.send", error, customError_type: "mqtt_send" });  // error_type=mqtt_send
logger.error({ method: "Mqtt.send", error: "No RTTI data", customError_type: "rtti_not_found" });
```

### HTTP request logging

`HttpLogger` (`dist/aws/runtime/logging/http-logger`) writes one info log per outbound HTTP request attempt. The
field names follow OpenTelemetry where possible (the `custom` prefix is removed when the log is written):

| Field | Value |
| --- | --- |
| `context` | Integration name in snake_case, e.g. `ocpi` |
| `trace_id` | Optional id that joins the attempts and requests of one run, e.g. a correlation id |
| `url_full`, `url_template` | The full URL, and an optional template without variable values (scheme and host removed) for aggregations |
| `http.response.status_code` | Status code, missing when no response was received |
| `http.client.request.duration` | Duration of the attempt in seconds |
| `http.response.body.size` | From the `content-length` header, missing when unknown |
| `http.request.resend_count` | 1 for the first retry, 2 for the second etc. Missing for the first attempt (OpenTelemetry: set if and only if the request was retried) |
| `error_type` | OpenTelemetry `error.type`: classifies the failure. It is the error name (e.g. `TypeError`), `_OTHER` for non-`Error` values, or the HTTP status code when a response with status 400 or more is received (e.g. `503`). Missing on success |
| `exception.type` | The name of the thrown `Error` when no response was received. Missing when the value is not an `Error` or the failure is an HTTP status |
| `exception.message` | The message of the error when no response was received. The stack trace is not logged |
| `outcome` | `success` or `error` of this attempt, the same as whether `error_type` is set |

Fields without a value are left out. The outcome of a request is the outcome of its last attempt.

Use it with ky through `createKyHooks` (`dist/aws/runtime/logging/http-interceptors`):

```ts
const response = await ky.get(url, {
  hooks: createKyHooks(
    new HttpLogger({
      context: "ocpi",
      url,
      traceId: correlationId,
      urlTemplate: url.split("?")[0],
    }),
  ),
  retry: 2,
});
```

- Every attempt is logged once, also retries: a response in `afterResponse`, an attempt that failed without a response
  (network error, timeout) in `beforeRetry`, and the last failed attempt in `beforeError`.
- The duration of a failed attempt ends when the request failed. Ky runs `beforeRetry` only after the retry delay, so
  the hooks wrap `fetch` in an `init` hook to record the failure time, and the delay is not counted.
- Create the hooks and the `HttpLogger` for each request. They keep the timer and the failure time of one request, so
  sharing them between concurrent requests (e.g. with `ky.extend`) would mix the timings.

For undici, `createLoggingInterceptor(httpLogger)` logs the status, duration and body size of a request with an undici interceptor, without the resend count.
