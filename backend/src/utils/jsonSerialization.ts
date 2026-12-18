export function bigIntJsonReplacer(
  _key: string,
  value: unknown,
): unknown {
  if (typeof value !== 'bigint') {
    return value;
  }

  const max = BigInt(Number.MAX_SAFE_INTEGER);
  const min = BigInt(Number.MIN_SAFE_INTEGER);

  if (value >= min && value <= max) {
    return Number(value);
  }

  return value.toString();
}
