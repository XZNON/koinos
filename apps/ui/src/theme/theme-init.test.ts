import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { parsePreference, resolveTheme, THEME_KEY, THEME_PREFERENCES } from './theme.js';

const source = readFileSync(new URL('../../public/theme-init.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

/** Runs the head script against fake globals and returns what it set on <html>. */
function run(stored: string | null, systemDark: boolean) {
  const attrs: Record<string, string> = {};
  const style: { colorScheme?: string } = {};
  const window = {
    localStorage: {
      getItem: (key: string) => {
        if (stored === 'throws') throw new Error('blocked');
        return key === THEME_KEY ? stored : null;
      },
    },
    matchMedia: () => ({ matches: systemDark }),
  };
  const document = {
    documentElement: { setAttribute: (k: string, v: string) => (attrs[k] = v), style },
  };
  runInNewContext(source, { window, document });
  return { theme: attrs['data-theme'], colorScheme: style.colorScheme };
}

describe('theme-init.js', () => {
  it('is a blocking external script in index.html, not inline', () => {
    expect(html).toMatch(/<script src="\/theme-init\.js"><\/script>/);
    expect(html).not.toMatch(/<script>[^<]/);
  });
  it('uses the storage key of theme.ts', () => {
    expect(source).toContain(THEME_KEY);
  });
  it.each([...THEME_PREFERENCES, 'purple', null, 'throws'])(
    'resolves %s like theme.ts for both system settings',
    (stored) => {
      for (const systemDark of [true, false]) {
        const raw = stored === 'throws' ? null : stored;
        const expected = resolveTheme(parsePreference(raw), systemDark);
        expect(run(stored, systemDark)).toEqual({ theme: expected, colorScheme: expected });
      }
    },
  );
});
