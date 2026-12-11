/** Joins class names, skipping falsy values. Later classes win only by Tailwind source order, so pass overrides sparingly. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}
