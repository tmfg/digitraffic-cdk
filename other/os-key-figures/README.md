# OS Key Figures

Collects monthly Digitraffic API usage statistics from the OpenSearch access logs, saves them to Aurora MySQL and creates HTML chart pages from them.

This project **creates** the statistics. It has no user interface of its own.
The [digitraffic-statistics](../digitraffic-statistics/README.md) project
**shows** them: it serves the chart pages made here and runs a web application
that reads the same `key_figures` table.

## Table of Contents

- [Overview](#overview)
- [Design](#design)
- [Configuration](#configuration)
- [Running Manually](#running-manually)
- [Deployment](#deployment)
- [Extending the Code](#extending-the-code)
  - [Adding a New Metric](#scenario-1-adding-a-new-metric)
  - [Adding a New Service](#scenario-2-adding-a-new-service)
- [Integration Tests](#integration-tests)

---

## Overview

The stack has two Lambda functions. Both run on the 1st day of every month (times in UTC):

| Lambda | Runs at | What it does |
|--------|---------|--------------|
| `CollectOsKeyFigures` | 03:00–04:45, one EventBridge rule per service and endpoint group | Collects the previous month's metrics from the OpenSearch access logs and saves them to the `key_figures` table |
| `CreateKeyFigureVisualizations` | 05:00 | Reads the `key_figures` table, creates HTML chart pages and uploads them to the S3 bucket set in `visualizationsBucketName` |

`CollectOsKeyFigures` collects metrics such as:
- HTTP request counts
- Bytes transferred
- Unique IP addresses
- Top referers, user agents, and digitraffic-users

Metrics are collected per-service (RAIL, ROAD, MARINE, AFIR) and per-endpoint.

The [digitraffic-statistics](../digitraffic-statistics/README.md) stack serves the chart pages at `digitraffic-api-statistics`. Its `digitraffic-monthly` application also reads the `key_figures` table.

---

## Design

The codebase follows **Hexagonal Architecture (Ports and Adapters)**:

```mermaid
classDiagram
    direction TB
    
    %% Lambda Handler
    class LambdaHandler {
        +handler(event)
    }
    
    %% Driving Ports
    class ForCollectingMetrics {
        <<interface>>
    }
    class ForDiscoveringEndpoints {
        <<interface>>
    }
    
    %% Domain Services
    class MetricCollectionService {
        +collectAndPersist()
    }
    class EndpointDiscoveryService {
        +discoverEndpoints()
    }
    
    %% Driven Ports
    class ForRetrievingMetrics {
        <<interface>>
    }
    class ForPersistingMetrics {
        <<interface>>
    }
    class ForFetchingResources {
        <<interface>>
    }
    
    %% Adapters
    class OpenSearchMetricSource
    class MySqlMetricStore
    class KyResourceFetcher
    
    %% Relationships
    LambdaHandler --> ForCollectingMetrics : uses
    LambdaHandler --> ForDiscoveringEndpoints : uses
    
    ForCollectingMetrics <|.. MetricCollectionService : implements
    ForDiscoveringEndpoints <|.. EndpointDiscoveryService : implements
    
    MetricCollectionService --> ForRetrievingMetrics : uses
    MetricCollectionService --> ForPersistingMetrics : uses
    EndpointDiscoveryService --> ForFetchingResources : uses
    
    ForRetrievingMetrics <|.. OpenSearchMetricSource : implements
    ForPersistingMetrics <|.. MySqlMetricStore : implements
    ForFetchingResources <|.. KyResourceFetcher : implements
```

### Key Concepts

#### Domain Types

| Term | Description |
|------|-------------|
| **Service** | Enum representing Digitraffic services: `RAIL`, `ROAD`, `MARINE`, `AFIR`, `ALL` |
| **MetricScope** | Defines *what* we're collecting metrics for — a service, optionally an endpoint, and a `storageTag` for database persistence |
| **MetricDefinition** | Defines *which* metric to collect — name and value type (`SCALAR` or `CATEGORICAL_COUNTS`) |
| **TimePeriod** | The time range for metric collection (`from`/`to` dates) |

#### Error Types

| Term | Description |
|------|-------------|
| **CollectionError** | Base error class with context: scope, definition, input values, and stack trace |
| **MetricSourceError** | Error from data retrieval (OpenSearch). Extends `CollectionError` with optional `statusCode` |
| **MetricStoreError** | Error from persistence (MySQL). Extends `CollectionError` with optional `operation` name |

#### Domain Services

| Term | Description |
|------|-------------|
| **MetricCollectionService** | Orchestrates metric collection — retrieves metrics via `ForRetrievingMetrics` port and persists via `ForPersistingMetrics` port. Implements `ForCollectingMetrics` driving port |
| **EndpointDiscoveryService** | Discovers API endpoints from OpenAPI specs and custom configurations. Uses `ForFetchingResources` port. Implements `ForDiscoveringEndpoints` driving port |

---

## Configuration

Configuration is loaded from environment variables in `handler-config.ts`

### Database connection

Both Lambdas connect to Aurora MySQL with `mysql2` over TLS. The connection
options are created in `src/adapters/driven/mysql/mysql-connection-options.ts`.
The server certificate and host name are verified against the AWS RDS CA
certificates in the `aws-ssl-profiles` package. The local test database
(`localhost`) also uses TLS, but its self-signed certificate is not verified.

---

## Running Manually

`CollectOsKeyFigures` is run by EventBridge rules on the 1st of every month (see `os-key-figures-stack.ts`), and it collects the previous month by default. To run it manually, invoke it with the same event the rules use. You can also add `MONTH` to collect a specific month:

| Field | Required | Description |
|-------|----------|-------------|
| `TRANSPORT_TYPE` | yes | `*` (totals across all services), `rail`, `road`, `marine` or `afir` |
| `ENDPOINT_GROUP` | no | Which group of endpoints to collect, starting from 1. Rail is split into 2 groups and road into 3 so that each run fits in the 15 minute Lambda timeout |
| `TOTAL_GROUPS` | no | Number of endpoint groups, defaults to 1 |
| `MONTH` | no | Month to collect in `YYYY-MM` format, defaults to the previous month |

```bash
aws lambda invoke --function-name CollectOsKeyFigures \
  --invocation-type Event \
  --cli-binary-format raw-in-base64-out \
  --payload '{"TRANSPORT_TYPE":"rail","ENDPOINT_GROUP":1,"TOTAL_GROUPS":2,"MONTH":"2026-09"}' \
  /dev/stdout
```

If the month has already been collected, the new values are written to the `duplicates` table and `key_figures` is not changed. To replace the values in `key_figures`, delete the existing rows for that month first. Run `CreateKeyFigureVisualizations` afterwards to update the visualizations.

---

## Deployment

The stack `OsKeyFiguresStackProd` is deployed to the Status prod account. Run these in this project directory:

```bash
rushx cdk-diff-status-prod
rushx cdk-deploy-status-prod
```

Both scripts build the project first, and the deploy script asks for confirmation before it deploys.

---

## Extending the Code

This section describes how to extend the codebase for adding a new metric or a new service.

### Scenario 1: Adding a New Metric

**Situation:** A new metric needs to be collected from the services.

#### Steps

**Step 1: Add the metric definition** (`src/lambda/handler-config.ts`)

```typescript
function createMetricDefinitions(): MetricDefinition[] {
  return [
    // ... existing metrics
    { name: "New Metric Name", valueType: MetricValueType.SCALAR },
  ];
}
```

**Step 2: Add the query logic** (`src/adapters/driven/opensearch/opensearch-metric-source.ts`)

Add a new case in `getMetricQuery()`:

```typescript
case "New Metric Name":
  return new CountMetricQuery(
    this.config.accountNames,
    definition.name,
    index,
    'request:"\\/api\\/v2\\/graphql*"',  // Additional query condition
  );
```

If the metric requires a new query pattern (not COUNT, SUM, CARDINALITY, or TERMS), you'll need to create a new `MetricQuery` subclass in `metric-query.ts`.

If the metric uses a different OpenSearch index, update `getMetricQuery()` to handle index selection based on the metric scope and definition. 

---

### Scenario 2: Adding a New Service

**Situation:** A new service (e.g., "NEW_SERVICE") has been developed, and we want to collect the same metrics from it.

#### Steps

**Step 1: Add to the Service enum** (`src/domain/types/service.ts`)

```typescript
export enum Service {
  ALL = "*",
  RAIL = "rail",
  ROAD = "road",
  MARINE = "marine",
  AFIR = "afir",
  NEW_SERVICE = "new_service",  // Add new service
}
```

The lambda event's `TRANSPORT_TYPE` accepts every value in the enum, so nothing else is needed for parsing.

**Step 2: Add OpenAPI URL for endpoint discovery** (`src/lambda/handler-config.ts`)

```typescript
function createEndpointDiscoveryConfig(): EndpointDiscoveryConfig {
  const openApiUrls = new Map<Service, string>([
    // ... existing entries
    [Service.NEW_SERVICE, "https://new_service.digitraffic.fi/swagger/openapi.json"],
  ]);
  // ...
}
```

**Step 3: Add any custom endpoints** (if needed)

```typescript
const customEndpoints = new Map<Service, string[]>([
  // ... existing entries
  [Service.NEW_SERVICE, ["/api/custom/endpoint"]],
]);
```

**Step 4: Update account names configuration**

```typescript
function createAccountNames(): Record<Service, string> {
  return {
    // ... existing entries
    [Service.NEW_SERVICE]: getEnvVariable("NEW_SERVICE_ACCOUNT_NAME"),
  };
}
```

**Step 5: Add environment variables and collect statistics for the new service** (`os-key-figures-stack.ts`)

Add environment variables to `lambdaConf` and add a new rule.

**Step 6 (OPTIONAL): Visualize the new service metrics**

- **Update create-visualizations.ts Lambda**: Add the new service into the HTML generation logic.
- **Update digitraffic-statistics project**: Update the `digitraffic-statistics` project to include it.

---

## Integration Tests

Integration tests use Docker Compose to spin up OpenSearch and MySQL containers.

### Running the Tests

#### 1. Start the test containers

```bash
rushx test:integration:setup
```

Wait for containers to be healthy (about 10-30 seconds).

#### 2. Run the integration tests

```bash
rushx test:integration
```

#### 3. Stop the containers when done

```bash
rushx test:integration:teardown
```

### One-liner (all steps)

```bash
rushx test:integration:setup && rushx test:integration && rushx test:integration:teardown
```

### Run a specific test

```bash
rushx test:integration --test-name-pattern "TEST_NAME"
```

### Test Structure

- **`src/__test__/integration/docker-compose.yml`** - Defines OpenSearch (port 9200) and MySQL (port 3306). Keep the MySQL major version the same as in Aurora (8.4)
- **`src/__test__/integration/setup.ts`** - Test utilities for seeding data and managing test infrastructure

### Troubleshooting

**OpenSearch not ready:**
```bash
curl http://localhost:9200/_cluster/health
```
Should return `status: "green"` or `"yellow"`.

**Clean restart:**
```bash
rushx test:integration:teardown
docker volume prune -f
rushx run test:integration:setup
```
