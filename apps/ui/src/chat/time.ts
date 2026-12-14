/**
 * The time shown in the 36 px gutter of a grouped row: hours and minutes without the AM/PM mark,
 * so it stays on one line in any locale. The full time stays in the row's `title` and `dateTime`.
 */
export function gutterTime(iso: string): string {
  const parts = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).formatToParts(
    new Date(iso),
  );
  return parts
    .filter((p) => p.type !== 'dayPeriod')
    .map((p) => p.value)
    .join('')
    .trim();
}
