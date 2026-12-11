/** Up to two uppercase letters from the first and last word of a name; "?" when there is none. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const first = words[0] ?? '';
  const last = words.length > 1 ? (words[words.length - 1] ?? '') : '';
  const letters = [...first][0] ?? '';
  const more = [...last][0] ?? '';
  return (letters + more).toUpperCase();
}
