import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { helpStorage, WELCOME_KEY } from '../help/storage.js';
import { Landscape } from '../ui/Landscape.js';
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
  const [welcome, setWelcome] = useState(() => helpStorage.get(WELCOME_KEY) !== '1');
  const { preference, setPreference } = useTheme();
  return (
    <section aria-labelledby="appearance" className="mt-6">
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
                'theme-choice flex cursor-pointer items-center gap-2 rounded-card border p-2.5 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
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
              <span aria-hidden className="theme-sample" data-preview={value}>
                <i />
                <i />
              </span>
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
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
          <div>
            <h3 className="text-sm font-semibold text-ink-strong">Scenery</h3>
            <p className="mt-1 text-sm text-ink-muted">
              Use the image button to change the landscape.
            </p>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={welcome}
                onChange={(e) => {
                  setWelcome(e.target.checked);
                  helpStorage.set(WELCOME_KEY, e.target.checked ? '0' : '1');
                }}
              />
              Show welcome banner
            </label>
          </div>
          <div className="relative h-24 w-full overflow-hidden rounded-card sm:w-52">
            <Landscape full />
          </div>
        </div>
      </Panel>
    </section>
  );
}
