/**
 * Converts a Postgres `bigint` value (a string from `pg`) to a JavaScript number.
 * Every int8 column in the schema (sequence numbers, micro-USD) stays far below 2^53; a value
 * beyond that range is a bug, so this throws instead of losing precision.
 */
export function int8ToNumber(value: string | number | bigint): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new RangeError('int8 value is outside the safe integer range');
  }
  return n;
}
