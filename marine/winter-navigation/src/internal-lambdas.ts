import { Scheduler } from "@digitraffic/common/dist/aws/infra/scheduler";
import { FunctionBuilder } from "@digitraffic/common/dist/aws/infra/stack/dt-function";
import { DtFunctionAlarms } from "@digitraffic/common/dist/aws/infra/stack/dt-function-alarms";
import type { DigitrafficStack } from "@digitraffic/common/dist/aws/infra/stack/stack";
import { Duration } from "aws-cdk-lib";
import { ComparisonOperator } from "aws-cdk-lib/aws-cloudwatch";
import type { Function as AwsFunction } from "aws-cdk-lib/aws-lambda";

export function create(stack: DigitrafficStack): void {
  const updateLambda = createUpdateDataLambda(stack);

  Scheduler.everyMinutes(stack, "UpdateDataRule", 5, updateLambda);
}

function createUpdateDataLambda(stack: DigitrafficStack): AwsFunction {
  const environment = stack.createLambdaEnvironment();

  return FunctionBuilder.create(stack, "update-data")
    .withEnvironment(environment)
    .withTimeout(Duration.minutes(5))
    .withMemorySize(512)
    .withAlarms(
      // Lambda retries failed runs, so alarm only when errors last for three 5-minute periods in a row
      new DtFunctionAlarms().withErrorAlarm({
        threshold: 1,
        evaluationPeriods: 3,
        datapointsToAlarm: 3,
        comparisonOperator:
          ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      }),
    )
    .build();
}
