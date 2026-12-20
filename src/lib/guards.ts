/** Runtime type guards and error descriptions shared by the adapters and the rules. */

export const isString = (value: unknown): value is string => typeof value === 'string';

/** An object with string keys: an array is not a record. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What an unknown thrown value says, for error messages. */
export const describeValue = (value: unknown): string =>
  value instanceof Error
    ? value.message
    : typeof value === 'string'
      ? value
      : (JSON.stringify(value) ?? String(value));
