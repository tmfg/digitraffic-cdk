# digitraffic-statistics

This project **shows** Digitraffic API usage statistics on the web. It does not
collect them. The [os-key-figures](../os-key-figures/README.md) project
**creates** them: it saves the monthly figures to the `key_figures` table in
Aurora MySQL and makes the chart pages served here.

The stack creates an API Gateway
REST API with its own domain name, and the API accepts requests only from the
allowed IP addresses. The API has two resources:

- `digitraffic-api-statistics`: static HTML chart pages served from an S3
  bucket. The `CreateKeyFigureVisualizations` Lambda in
  [os-key-figures](../os-key-figures/README.md) creates the pages every month,
  see
  [create-visualizations.ts](../os-key-figures/src/lambda/create-visualizations.ts).
- `digitraffic-monthly`: the `digitraffic-figures` Python application for
  viewing the statistics. It runs as a container Lambda and reads the
  `key_figures` table that os-key-figures fills every month. See
  [digitraffic-figures/README.md](digitraffic-figures/README.md).

## Deployment

The stack `DigitrafficStatisticsStack` is deployed to the Status prod account.

Before deploying Python application or dependency changes, verify the container
build locally from this project directory:

```bash
rushx check:python-image
```

This builds the same `linux/arm64` image used by Lambda and checks that Python
dependencies install and the application compiles. It requires Docker Desktop and
does not deploy to AWS. Then check the changes and deploy the stack:

```bash
rushx cdk-diff-status-prod
rushx cdk-deploy-status-prod
```

Both scripts build the project first, and the deploy script asks for
confirmation before it deploys. The deploy builds the container image, so
Docker must be running.
