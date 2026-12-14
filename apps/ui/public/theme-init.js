/*
 * Runs in <head> before the first paint, in both builds (an external file, so no inline script).
 * Same rule as src/theme/theme.ts: the stored preference `koinos.theme.v1` is light, dark or
 * system; anything else means system, which follows the operating system. theme-init.test.ts runs
 * this file against theme.ts so the two cannot drift.
 */
(function () {
  try {
    var stored = null;
    try {
      stored = window.localStorage.getItem('koinos.theme.v1');
    } catch (e) {
      stored = null;
    }
    var systemDark =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    var theme = stored === 'dark' || (stored !== 'light' && systemDark) ? 'dark' : 'light';
    var root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme;
  } catch (e) {
    /* leave the default (light) */
  }
})();
