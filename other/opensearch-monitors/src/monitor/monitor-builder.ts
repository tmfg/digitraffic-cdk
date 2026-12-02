import type { AggregateFilter, TermsAggregate } from "./aggregates.js";
import type { OSLogField } from "./fields.js";
import type { OSMonitor } from "./monitor.js";
import type {
  BoolOrQuery,
  BoolQuery,
  ExistsQuery,
  MatchPhraseQuery,
  MultiMatchPhraseQuery,
  Order,
  PrefixQuery,
  Query,
  QueryStringQuery,
  RangeQuery,
  RegExpQuery,
  ScriptedMetric,
  ScriptQuery,
  Sort,
  WildcardQuery,
} from "./queries.js";
import type { OSTrigger } from "./triggers.js";
import {
  triggerAlways,
  triggerWhenAggregationBucketsFound,
  triggerWhenLineCountOutside,
  triggerWhenLinesFound,
  triggerWhenSumOutside,
} from "./triggers.js";

/**
 * Utilities and a fluent builder for composing OpenSearch monitor definitions.
 *
 * The builder combines:
 * - query filters (`and`/`not`) and environment scoping
 * - a rolling time window (`rangeInMinutes` with optional delayed end)
 * - optional aggregations
 * - exactly one trigger condition/action set
 *
 * `build()` returns the final `OSMonitor` payload consumed by monitor deployment.
 *
 * Time-limited filter example: suppress a known error only until a given date, after which
 * matching documents are no longer excluded and the monitor alerts on them again automatically.
 *
 * ```ts
 * builder.not(
 *   and(
 *     matchPhrase("exception.message", "Known upstream outage"),
 *     before("2026-10-01T00:00:00Z"),
 *   ),
 * );
 * // TODO: remove this filter after 2026-10-01, it is a no-op after that date
 * ```
 *
 * Recurring daily window example: suppress errors known to happen only during a daily
 * maintenance/downtime window (e.g. an upstream service closed 19:00-06:30 local time).
 *
 * ```ts
 * builder.not(
 *   and(
 *     matchPhrase("exception.message", "Known upstream nightly closure"),
 *     duringDailyWindow(19, 0, 6, 30),
 *   ),
 * );
 * ```
 */

export type OsDomain =
  | "marine"
  | "road"
  | "rail"
  | "afir"
  | "catalog"
  | "parking"
  | "status"
  | "tis"
  | "cloudfront"
  | "weathercam"
  | "portactivity";

export interface MonitorConfig {
  domain: OsDomain;
  env: string;
  index: string;
  cron: string;
  /// 60*12 is max supported range!
  rangeInMinutes: number;
  delayInMinutes?: number;
  phrases: Query[];
  aggs?: AggregateFilter[];
  slackDestinations: string[];
  throttleMinutes: number;
  messageSubject: string;
  runbookSearchLink: string;
}

export function queryString(query: string): QueryStringQuery {
  return { query_string: { query } };
}

export function matchPhrase(
  field: OSLogField,
  query: string,
): MatchPhraseQuery {
  return { match_phrase: { [field]: { query } } };
}

export function matchPrefix(field: OSLogField, query: string): PrefixQuery {
  return { prefix: { [field]: query } };
}

export function multiMatchPhrase(
  field: OSLogField | OSLogField[],
  query: string,
): MultiMatchPhraseQuery {
  return {
    multi_match: {
      query,
      fields: Array.isArray(field) ? field : [field],
      type: "phrase",
    },
  };
}

export function matchWildcardPhrase(
  field: OSLogField,
  value: string,
): WildcardQuery {
  return { wildcard: { [field]: { value } } };
}

export function matchRegExpPhrase(
  field: OSLogField,
  value: string,
): RegExpQuery {
  return { regexp: { [field]: { value } } };
}

export function aggregateTerms(
  field: OSLogField,
  {
    name,
    bucketFilter,
    innerAggregate,
  }: {
    name?: string;
    bucketFilter?: AggregateFilter;
    innerAggregate?: TermsAggregate;
  },
): TermsAggregate {
  name = name ?? field.replace(".", "_");
  return {
    [name]: {
      terms: {
        field: field,
      },
      ...(innerAggregate && {
        aggregations: innerAggregate,
      }),
      ...(bucketFilter && {
        aggregations: {
          [bucketFilter.name]: {
            bucket_selector: {
              buckets_path: bucketFilter.bucketPaths,
              script: bucketFilter.script,
            },
          },
        },
      }),
    },
  };
}

/* { "script" : { "script" : "doc['record.metrics.memorySizeMB'].value - doc['record.metrics.maxMemoryUsedMB'].value < 20" }} */
export function script(script: string): ScriptQuery {
  return { script: { script: script } };
}

export function exists(field: string): ExistsQuery {
  return {
    exists: {
      field,
    },
  };
}

function bool(must: Query[], mustNot: Query[]): BoolQuery {
  return {
    bool: {
      must,
      must_not: mustNot,
    },
  };
}

export function or(...queries: Query[]): BoolOrQuery {
  return {
    bool: {
      should: queries,
    },
  };
}

/** Combines queries with AND semantics. Useful for scoping a `.not()` exclusion, e.g. together with `before()` to make it expire automatically. */
export function and(...queries: Query[]): BoolQuery {
  return bool(queries, []);
}

/** Matches documents dated before the given date (exclusive of `date`). Combine with `and()` inside `.not()` to build a self-expiring suppression. */
export function before(date: string): RangeQuery {
  return matchRange("@timestamp", null, date);
}

/**
 * Matches documents whose `@timestamp`, converted to the given IANA zone, falls within a recurring
 * daily time-of-day window. Handles windows that cross midnight (e.g. 19:00-07:30).
 * `zoneId` accepts any Java `ZoneId.of()` value, e.g. an IANA region ("Europe/Helsinki"), a fixed
 * offset ("+02:00"), or "Z"/"UTC".
 */
export function duringDailyWindow(
  startHour: number,
  startMinute: number,
  endHour: number,
  endMinute: number,
  zoneId: string = "Europe/Helsinki",
): ScriptQuery {
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  const comparison =
    start <= end
      ? `minutesOfDay >= ${start} && minutesOfDay < ${end}`
      : `minutesOfDay >= ${start} || minutesOfDay < ${end}`;
  return script(
    `def zdt = doc['@timestamp'].value.withZoneSameInstant(ZoneId.of('${zoneId}')); def minutesOfDay = zdt.getHour() * 60 + zdt.getMinute(); ${comparison}`,
  );
}

function sort(field: OSLogField, order: Order): Sort {
  return { [field]: { order } };
}

function createTimeRange(
  minutes: number,
  minutesTo: number | undefined = undefined,
): RangeQuery {
  return matchRange(
    "@timestamp",
    `now-${minutes}m`,
    minutesTo === undefined ? null : `now-${minutesTo}m`,
  );
}

/** inclusive range */
export function matchRange(
  field: OSLogField,

  from: string | number | null,

  to: string | number | null,
): RangeQuery {
  return { range: { [field]: { from, to } } };
}

function getThrottle(config: MonitorConfig): number {
  return config.throttleMinutes ?? config.rangeInMinutes * 2;
}

function formatDuration(minutes: number): string {
  return minutes >= 60 && minutes % 60 === 0
    ? `${minutes / 60} h`
    : `${minutes} min`;
}

/** Human readable description of the query window, e.g. "last 60 min" or "last 5 min, ending 2 min ago". */
function describeTimeWindow(
  rangeInMinutes: number,
  delayInMinutes?: number,
): string {
  const window = `last ${formatDuration(rangeInMinutes)}`;
  return delayInMinutes
    ? `${window}, ending ${formatDuration(delayInMinutes)} ago`
    : window;
}

/** Appends the query time window to the subject of every action so alerts show which period they cover. */
function withTimeWindow(trigger: OSTrigger, timeWindow: string): OSTrigger {
  return {
    ...trigger,
    actions: trigger.actions.map((action) => ({
      ...action,
      subject: `${action.subject} (${timeWindow})`,
    })),
  };
}

export class OsMonitorBuilder {
  /**
   * Builds a single OpenSearch monitor from `MonitorConfig` + fluent query/trigger steps.
   *
   * By default the trigger is "line count more than 0" until replaced by methods
   * like `notInRange`, `sum`, `moreThan`, or `always`.
   */
  readonly config: MonitorConfig;

  readonly name: string;
  readonly cron: string;
  readonly index: string;
  readonly phrases: Query[];
  readonly notPhrases: Query[];
  readonly aggs: ScriptedMetric | TermsAggregate;

  messageSubject: string;
  rangeInMinutes: number;
  delayInMinutes?: number;
  hitCount: number;
  trigger: OSTrigger;

  constructor(name: string, config: MonitorConfig) {
    this.config = config;
    this.name = `${config.domain.toUpperCase()} ${config.env.toUpperCase()} ${name}`;
    this.cron = config.cron;
    this.index = config.index;
    this.messageSubject = config.messageSubject;
    this.rangeInMinutes = config.rangeInMinutes;
    this.delayInMinutes = config.delayInMinutes;
    this.phrases = ([] as Query[]).concat(config.phrases);
    this.notPhrases = [];
    this.aggs = {};
    this.hitCount = 1;
    this.trigger = triggerWhenLinesFound(
      this.name,
      this.config.runbookSearchLink,
      this.config.slackDestinations,
      getThrottle(config),
      this.messageSubject,
    );
  }

  level(level: string): this {
    return this.and(matchPhrase("level", level));
  }

  logLine(value: string): this {
    return this.and(matchPhrase("log_line", value));
  }

  app(value: string): this {
    return this.and(matchPhrase("app", value));
  }

  loggerName(value: string): this {
    return this.and(matchPhrase("logger_name", value));
  }

  logGroup(value: string): this {
    return this.and(matchPhrase("@log_group", value));
  }

  logStream(value: string): this {
    return this.and(matchPhrase("@log_stream", value));
  }

  match(field: OSLogField, value: string): this {
    return this.and(matchPhrase(field, value));
  }

  /** recreate trigger after you call this! */
  withMessage(subject: string, link: string | undefined = undefined): this {
    this.messageSubject = subject;

    if (link) {
      this.messageSubject += ` <${link}|Opensearch>`;
    }

    return this;
  }

  and(...phrases: Query[]): this {
    this.phrases.push(...phrases);

    return this;
  }

  not(...phrases: Query[]): this {
    this.notPhrases.push(...phrases);

    return this;
  }

  /**
   * Timerange in minutes
   */
  minutes(minutes: number): this {
    this.rangeInMinutes = minutes;

    return this;
  }

  delay(minutes: number): this {
    this.delayInMinutes = minutes;

    return this;
  }

  /** How many matching lines the query returns, for alert messages that list every hit rather than a sample. */
  hits(count: number): this {
    this.hitCount = count;

    return this;
  }

  /**
   * trigger when outside inclusive range
   */
  notInRange(from: number, to: number): this {
    this.trigger = triggerWhenLineCountOutside(
      this.name,
      this.config.runbookSearchLink,
      this.config.slackDestinations,
      getThrottle(this.config),
      from,
      to,
      this.messageSubject,
    );

    return this;
  }

  moreThan(threshold: number = 0): this {
    this.trigger = triggerWhenLinesFound(
      this.name,
      this.config.runbookSearchLink,
      this.config.slackDestinations,
      getThrottle(this.config),
      this.messageSubject,
      threshold,
    );

    return this;
  }

  always(): this {
    this.trigger = triggerAlways(
      this.name,
      this.config.runbookSearchLink,
      this.config.slackDestinations,
      getThrottle(this.config),
      this.messageSubject,
    );

    return this;
  }

  aggregationBucketsMoreThan(aggName: string, threshold: number = 0): this {
    this.trigger = triggerWhenAggregationBucketsFound(
      this.name,
      this.config.runbookSearchLink,
      aggName,
      this.config.slackDestinations,
      getThrottle(this.config),
      this.messageSubject,
      threshold,
    );

    return this;
  }

  sum(field: string, betweenLower: number, betweenUpper: number): this {
    // Keep MB aggregation for trigger comparison and legacy compatibility.
    this.aggs[`sum_${field}`] = {
      scripted_metric: {
        init_script: "state.responses = ['total': 0L]",
        map_script: "state.responses.total+= doc['bytes'].value",
        combine_script: "state.responses",
        reduce_script:
          "def sum = ['total': 0L]; for (responses in states) { sum.total += responses['total']; } return (sum.total / (1000*1000));",
      },
    };

    // Additional GB aggregation used by alert subjects for easier comparison.
    this.aggs[`sum_${field}_gb`] = {
      scripted_metric: {
        init_script: "state.responses = ['total': 0L]",
        map_script: "state.responses.total+= doc['bytes'].value",
        combine_script: "state.responses",
        reduce_script:
          "def sum = ['total': 0L]; for (responses in states) { sum.total += responses['total']; } return (sum.total / (1000*1000*1000));",
      },
    };

    this.trigger = triggerWhenSumOutside(
      this.name,
      this.config.runbookSearchLink,
      field,
      this.config.slackDestinations,
      getThrottle(this.config),
      betweenLower,
      betweenUpper,
      this.messageSubject,
    );

    return this;
  }

  aggregate(agg: TermsAggregate): this {
    const key = Object.keys(agg)[0];
    if (key !== undefined) {
      const val = agg[key];
      if (val === undefined) {
        throw new Error(`Aggregate ${key} is undefined`);
      }
      this.aggs[key] = val;
    }
    return this;
  }

  build(): OSMonitor {
    // Build a rolling time-window query: now-rangeInMinutes .. now (or delayed end).
    return {
      name: this.name,
      cron: this.cron,
      indices: [this.index],
      query: {
        size: this.hitCount,
        query: bool(
          [
            createTimeRange(this.rangeInMinutes, this.delayInMinutes),
            matchPhrase("env", this.config.env),
            ...this.phrases,
          ],
          this.notPhrases,
        ),
        sort: [sort("@timestamp", "desc")],
      },

      aggregations: this.aggs,
      triggers: [
        withTimeWindow(
          this.trigger,
          describeTimeWindow(this.rangeInMinutes, this.delayInMinutes),
        ),
      ],
    };
  }
}
