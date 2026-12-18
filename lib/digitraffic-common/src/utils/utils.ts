import { inspect } from "node:util";
import { forIn, isObject } from "es-toolkit/compat";
import { EnvKeys } from "../aws/runtime/environment.js";
import type { Either } from "../types/either.js";

/**
 * Check if arrays have only elements that also exists also in other array.
 * Individual element count doesn't matter.
 * Function works only for primitive types and for other it just checks the reference to object.
 *
 * Some examples
 * bothArraysHasSameValues( [a, b], [b, a] )    => true
 * bothArraysHasSameValues( [a, a], [a, a, a] ) => true
 * bothArraysHasSameValues( [a, b], [a] )       => false
 *
 * Object references:
 * const o1 = { a: 1, b: 2};
 * const o2 = { a: 1, b: 2};
 * // Arrays has references to same objects
 * bothArraysHasSameValues([o1], [o1]))         => true
 * Arrays have references to different objects
 * bothArraysHasSameValues([o1], [o2]))         => false
 *
 * @param a first array to compare
 * @param b second array to compare
 */
export function bothArraysHasSameValues(
  a: null | undefined | unknown[],

  b: null | undefined | unknown[],
): boolean {
  if ((a && !b) || (!a && b)) {
    return false;
  } else if (!a && !b) {
    return true;
  }
  const aSet = new Set(a);
  const bSet = new Set(b);
  if (aSet.size !== bSet.size) {
    return false;
  }
  return Array.from(aSet).every((value) => bSet.has(value));
}

/**
 * Returns the last item on the array.  If the array is empty, throws an error!
 */
export function getLast<T>(array: T[], sortFunction?: (a: T) => number): T {
  return getFirstOrLast(false, array, sortFunction);
}

/**
 * Returns the first item on the array.  If the array is empty, throws an error!
 */
export function getFirst<T>(array: T[], sortFunction?: (a: T) => number): T {
  return getFirstOrLast(true, array, sortFunction);
}

function getFirstOrLast<T>(
  getFirst: boolean,
  array: T[],
  sortFunction?: (a: T) => number,
): T {
  if (array.length === 0) {
    throw new Error(
      `can't get ${getFirst ? "first" : "last"} from empty array!`,
    );
  }

  const index = getFirst ? 0 : array.length - 1;

  if (sortFunction) {
    return array.sort(sortFunction)[index] as T;
  }

  return array[index] as T;
}

/**
 * Gets environment variable. Throws error if variable is not found.
 *
 * @param key Environment key
 * @return string
 */
export function getEnvVariable(key: string): string {
  const either = getEnvVariableSafe(key);
  if (either.result === "error") {
    throw new Error(either.message);
  }
  return either.value;
}

/**
 * Gets environment variable. Safe version returns object with either ok or error status.
 * Easier to use for recovery than catching an error.
 *
 * @param key Environment key
 * @return Either<string>
 */
export function getEnvVariableSafe(key: string): Either<string> {
  const value = process.env[key];
  if (value === undefined) {
    return {
      result: "error",
      message: `Error: environment variable "${key}" is undefined.`,
    };
  }
  return { result: "ok", value };
}

/**
 * Sets environment variable.
 *
 * @param key Environment key
 * @param value Environment variable value
 */
export function setEnvVariable(key: string, value: string): void {
  process.env[key] = value;
}

export function setEnvVariableAwsRegion(value: string): void {
  setEnvVariable(EnvKeys.AWS_REGION, value);
}

/**
 * Gets environment variable. If environment variable is undefined, returns value of given function.
 *
 * @param key Environment key
 * @param fn Alternative function
 */
export function getEnvVariableOr<T>(key: string, fn: () => T): string | T {
  const either = getEnvVariableSafe(key);
  if (either.result === "ok") {
    return either.value;
  }
  return fn();
}

/**
 * Gets environment variable. If environment variable is undefined, returns given value.
 * Use to return an explicit alternative value e.g. in cases where environment variable may be undefined.
 *
 * @param key Environment key
 * @param orElse Alternative value
 */
export function getEnvVariableOrElse<T>(key: string, orElse: T): string | T {
  return getEnvVariableOr(key, () => orElse);
}

export function setSecretOverideAwsRegionEnv(region: string): void {
  setEnvVariable(EnvKeys.SECRET_OVERRIDE_AWS_REGION, region);
}

/**
 * ESLint won't allow to call Object.prototype builtin methods.
 * To call hasOwnProperty we must use Object.prototype.hasOwnProperty.call()
 * @param object to test for property
 * @param propertyName property name to check
 * @see https://eslint.org/docs/latest/rules/no-prototype-builtins
 */
export function hasOwnPropertySafe(
  object: object,
  propertyName: string,
): boolean {
  return Object.hasOwn(object, propertyName);
}

/**
 * Return an error message from the given object hat might be an Error object.
 * @param maybeError
 */
export function getErrorMessage(maybeError: unknown): string {
  if (maybeError instanceof Error) {
    return `${maybeError.name}: ${maybeError.message}`;
  }
  return String(maybeError);
}

/**
 * Converts the value to a string as JSON. JSON.stringify throws e.g. for a BigInt or a circular object
 * and returns undefined e.g. for a symbol, so these fall back to util.inspect. Custom inspect functions
 * are not called, because they could throw.
 */
export function stringifyValue(value: unknown): string {
  try {
    return JSON.stringify(value) ?? inspectValue(value);
  } catch {
    return inspectValue(value);
  }
}

function inspectValue(value: unknown): string {
  return inspect(value, { customInspect: false });
}

/**
 * @param value
 */

export function isDefined<T>(value: T | undefined | null): value is T {
  return value !== undefined && value !== null;
}

/**
 * Omits a key from an object deeply (also in nested objects). Creates and returns new object.
 *
 * @param obj Object to omit from
 * @param keysToOmit Keys to omit
 * @returns New same type of object as that was given as input but with the keys omitted.
 */
export function omitDeep<T>(obj: T, ...keysToOmit: readonly string[]): T {
  if (!isObject(obj)) {
    // primitive values are returned as-is
    return obj;
  }

  if (Array.isArray(obj)) {
    // recursively process arrays
    return obj.map((item) => omitDeep(item, ...keysToOmit)) as unknown as T;
  }

  const result: Record<string, unknown> = {};

  forIn(obj, (value, key) => {
    if (!keysToOmit.includes(key)) {
      result[key] = omitDeep(value, ...keysToOmit);
    }
  });

  return result as T;
}
