import { useSyncExternalStore } from 'react';
import { currentPreference, currentTheme, setThemePreference, subscribeTheme } from './store.js';
import { toggledPreference } from './theme.js';

export function useTheme() {
  const preference = useSyncExternalStore(subscribeTheme, currentPreference);
  const resolved = useSyncExternalStore(subscribeTheme, currentTheme);
  return {
    preference,
    resolved,
    setPreference: setThemePreference,
    toggle: () => setThemePreference(toggledPreference(resolved)),
  };
}
