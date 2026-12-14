import { helpStorage, type SafeStorage } from '../help/storage.js';
import {
  parsePreference,
  resolveTheme,
  THEME_KEY,
  type ResolvedTheme,
  type ThemePreference,
} from './theme.js';

const DARK_QUERY = '(prefers-color-scheme: dark)';
const listeners = new Set<() => void>();
let preference: ThemePreference = 'system';
let resolved: ResolvedTheme = 'light';
let started = false;

const media = (): MediaQueryList | undefined =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(DARK_QUERY)
    : undefined;

/**
 * Turn every transition off for one frame so the new colours land at once (better-ui animations
 * recipe), force a style flush, and restore after two frames.
 */
function withoutTransitions(change: () => void): void {
  if (typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.append(document.createTextNode('*,*::before,*::after{transition:none !important}'));
  document.head.append(style);
  change();
  void document.body?.offsetHeight;
  requestAnimationFrame(() => requestAnimationFrame(() => style.remove()));
}

function apply(next: ResolvedTheme): void {
  const root = document.documentElement;
  root.dataset.theme = next;
  root.style.colorScheme = next;
}

function refresh(animate: boolean): void {
  const next = resolveTheme(preference, media()?.matches ?? false);
  const changed = next !== resolved || document.documentElement.dataset.theme !== next;
  resolved = next;
  if (changed) {
    if (animate) withoutTransitions(() => apply(next));
    else apply(next);
  }
  for (const listener of listeners) listener();
}

/**
 * Read the stored preference and set `data-theme` and `color-scheme` on `<html>`. Call it before the
 * first render in both builds, so the sign-in screens are themed too. Follows OS changes while the
 * preference is `system`. Safe to call more than once.
 */
export function initTheme(storage: SafeStorage = helpStorage): void {
  preference = parsePreference(storage.get(THEME_KEY));
  refresh(false);
  if (started) return;
  started = true;
  media()?.addEventListener('change', () => {
    if (preference === 'system') refresh(true);
  });
}

export function setThemePreference(
  next: ThemePreference,
  storage: SafeStorage = helpStorage,
): void {
  preference = next;
  storage.set(THEME_KEY, next);
  refresh(true);
}

export const subscribeTheme = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const currentPreference = (): ThemePreference => preference;
export const currentTheme = (): ResolvedTheme => resolved;
