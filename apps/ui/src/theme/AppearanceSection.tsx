import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { Panel, cx } from '../ui/index.js';
import type { ThemePreference } from './theme.js';
import { useTheme } from './useTheme.js';

const CHOICES: { value: ThemePreference; label: string; icon: LucideIcon; hint: string }[] = [
  { value: 'system', label: 'Match system', icon: Monitor, hint: 'Follows your device setting' },
  { value: 'light', label: 'Light', icon: Sun, hint: 'Always light' },
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Always dark' },
];

/** Settings, Appearance: system, light or dark. Stored on this device only. */
export function AppearanceSection() {
  const { preference, setPreference } = useTheme();
  return (
    <section aria-labelledby="appearance" className="mt-6 max-w-xl">
      <Panel>
        <h2 id="appearance" className="text-sm font-semibold text-ink-strong">
          Appearance
        </h2>
        <p className="mt-0.5 text-sm text-ink-muted">Choose how Koinos looks on this device.</p>
        <div
          role="radiogroup"
          aria-labelledby="appearance"
          className="mt-3 grid gap-2 sm:grid-cols-3"
        >
          {CHOICES.map(({ value, label, icon: Icon, hint }) => (
            <label
              key={value}
              className={cx(
                'flex cursor-pointer items-center gap-2 rounded-control border px-3 py-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
                preference === value
                  ? 'border-accent bg-accent-soft text-accent-ink'
                  : 'border-field-line text-ink hover:bg-sunken',
              )}
            >
              <input
                type="radio"
                name="theme"
                value={value}
                checked={preference === value}
                onChange={() => setPreference(value)}
                className="sr-only"
              />
              <Icon aria-hidden size={16} strokeWidth={1.5} absoluteStrokeWidth />
              <span className="min-w-0">
                <span className="block font-medium">{label}</span>
                <span
                  className={cx(
                    'block text-xs',
                    preference === value ? 'text-accent-ink' : 'text-ink-muted',
                  )}
                >
                  {hint}
                </span>
              </span>
            </label>
          ))}
        </div>
      </Panel>
    </section>
  );
}
