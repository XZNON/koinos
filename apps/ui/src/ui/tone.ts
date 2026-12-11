export type Tone =
  'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger' | 'advisory' | 'p0';

/**
 * Soft tinted chip classes per tone. `advisory` is the yellow of judgment notes (10 §3) and `p0` the
 * solid red of the P0 count (10 §4.6); neither reuses a state colour for something else.
 */
const TONES: Record<Tone, string> = {
  neutral: 'bg-sunken text-ink',
  accent: 'bg-accent-soft text-accent-ink',
  info: 'bg-info-soft text-info-ink',
  success: 'bg-success-soft text-success-ink',
  warning: 'bg-warning-soft text-warning-ink',
  danger: 'bg-danger-soft text-danger-ink',
  advisory: 'bg-yellow-100 text-yellow-900',
  p0: 'bg-red-600 text-white',
};

export function toneClasses(tone: Tone): string {
  return TONES[tone];
}
