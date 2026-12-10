/** Micro-USD as dollars with up to 6 decimals trimmed to at least 2: `5000000` is `$5.00`. */
export function formatMicrousd(microusd: number): string {
  const text = (microusd / 1_000_000).toFixed(6).replace(/0+$/, '');
  const [whole = '0', frac = ''] = text.split('.');
  return `$${whole}.${frac.padEnd(2, '0')}`;
}

/** `spent` plus `reserved` against the ceiling, e.g. `$1.20 of $5.00 (reserved $0.10)`. */
export function spendLine(row: { ceiling: number; spent: number; reserved: number }): string {
  const base = `${formatMicrousd(row.spent)} of ${formatMicrousd(row.ceiling)}`;
  return row.reserved > 0 ? `${base} (reserved ${formatMicrousd(row.reserved)})` : base;
}

/** Seconds as `45 s`, `3 min` or `2 h 5 min`; null is `none queued`. */
export function formatAge(seconds: number | null): string {
  if (seconds === null) return 'none queued';
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`;
}
