import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');

/** `--color-x: oklch(L C H);` declarations inside the block that starts at `marker`. */
function tokens(marker: string, base: Record<string, string> = {}): Record<string, string> {
  // An example selector in a comment must never redirect the dark tests to the light block.
  const at = css.indexOf('\n' + marker + ' {');
  if (at < 0) throw new Error(`no block ${marker}`);
  const open = css.indexOf('{', at);
  let depth = 0;
  let close = open;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') depth -= 1;
    if (depth === 0) {
      close = i;
      break;
    }
  }
  const out = { ...base };
  for (const m of css.slice(open, close).matchAll(/--color-([\w-]+):\s*(oklch\([^)]*\))/g)) {
    out[m[1] as string] = m[2] as string;
  }
  return out;
}

function luminance(oklch: string): number {
  const [l = 0, c = 0, h = 0] = (oklch.match(/oklch\(([^)]*)\)/)?.[1] ?? '')
    .split(/[\s/]+/)
    .map(Number);
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ].map((v) => Math.min(1, Math.max(0, v)));
  return 0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0);
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function oklab(oklch: string): [number, number, number] {
  const [l = 0, c = 0, h = 0] = (oklch.match(/oklch\(([^)]*)\)/)?.[1] ?? '')
    .split(/[\s/]+/)
    .map(Number);
  return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
}

function oklabDistance(a: string, b: string): number {
  const [l1, a1, b1] = oklab(a);
  const [l2, a2, b2] = oklab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** Smallest OKLab distance allowed between two name colours in one theme (tuned from the tokens). */
const MIN_NAME_DISTANCE = 0.11;
const MIN_RED_DISTANCE = 0.08;
/** Pattern lines against the label fill, so stripes, dots and grids are obvious. */
const MIN_PATTERN_RATIO = 1.6;

const light = tokens('@theme static');
const themes = { light, dark: tokens(":root[data-theme='dark']", light) };
const SURFACES = [
  'app',
  'surface',
  'sunken',
  'header',
  'sidebar',
  'chat',
  'composer',
  'panel',
  'panel-head',
  'rail',
  'control',
  'control-hover',
];
const PAIRS: [string, string][] = [
  ['on-accent', 'accent'],
  ['on-accent', 'accent-strong'],
  ['accent-ink', 'accent-soft'],
  ['on-danger', 'danger'],
  ['on-danger', 'danger-strong'],
  ['danger-ink', 'danger-soft'],
  ['info-ink', 'info-soft'],
  ['success-ink', 'success-soft'],
  ['warning-ink', 'warning-soft'],
  ['on-agent', 'agent'],
  ['advisory-ink', 'advisory-soft'],
  ['advisory-ink', 'advisory-hover'],
  ['amber-ink', 'amber-soft'],
  ['on-p0', 'p0'],
  ['on-p0', 'p0-ok'],
  ['ink', 'accent-soft'],
];

describe.each(Object.entries(themes))('%s theme contrast', (_name, t) => {
  const get = (k: string) => {
    const v = t[k];
    if (!v) throw new Error(`missing token ${k}`);
    return v;
  };
  it.each(['ink-strong', 'ink', 'ink-muted'].flatMap((i) => SURFACES.map((s) => [i, s])))(
    'text %s on %s is at least 4.5:1',
    (ink, surface) => {
      expect(ratio(get(ink), get(surface))).toBeGreaterThanOrEqual(4.5);
    },
  );
  it.each(SURFACES)('input border is at least 3:1 on %s', (surface) => {
    expect(ratio(get('field-line'), get(surface))).toBeGreaterThanOrEqual(3);
  });
  it.each(PAIRS)('%s on %s is at least 4.5:1', (fg, bg) => {
    expect(ratio(get(fg), get(bg))).toBeGreaterThanOrEqual(4.5);
  });
  it.each(SURFACES.filter((s) => !s.startsWith('control')))(
    'a secondary button edge is visible on %s',
    (surface) => {
      expect(ratio(get('edge'), get(surface))).toBeGreaterThanOrEqual(1.5);
    },
  );
  describe.each(Array.from({ length: 8 }, (_, i) => i + 1))('identity colour %i', (n) => {
    it.each(['chat', 'sunken', 'surface', 'panel'])('name colour is at least 4.5:1 on %s', (bg) => {
      expect(ratio(get(`id-${n}`), get(bg))).toBeGreaterThanOrEqual(4.5);
    });
    it.each([`id-${n}-soft`, `id-${n}-pattern`])('label text is at least 4.5:1 on %s', (bg) => {
      expect(ratio(get(`id-${n}-deep`), get(bg))).toBeGreaterThanOrEqual(4.5);
    });
    it('initials are at least 4.5:1 on the solid avatar fill', () => {
      expect(ratio(get(`id-${n}-on`), get(`id-${n}-solid`))).toBeGreaterThanOrEqual(4.5);
    });
    it('the pattern shows against its fill', () => {
      expect(ratio(get(`id-${n}-pattern`), get(`id-${n}-soft`))).toBeGreaterThanOrEqual(
        MIN_PATTERN_RATIO,
      );
    });
  });
  it(`any two name colours are at least ${MIN_NAME_DISTANCE} apart in OKLab`, () => {
    const names = Array.from({ length: 8 }, (_, i) => get(`id-${i + 1}`));
    for (let i = 0; i < names.length; i += 1)
      for (let j = i + 1; j < names.length; j += 1)
        expect(oklabDistance(names[i] as string, names[j] as string)).toBeGreaterThanOrEqual(
          MIN_NAME_DISTANCE,
        );
  });
  it(`name colours stay ${MIN_RED_DISTANCE} from danger red and the advisory yellow`, () => {
    for (let i = 1; i <= 8; i += 1)
      for (const fixed of ['danger-ink', 'advisory-ink'])
        expect(oklabDistance(get(`id-${i}`), get(fixed))).toBeGreaterThanOrEqual(MIN_RED_DISTANCE);
  });
  it('neighbouring regions differ and the divider is visible', () => {
    const pairs: [string, string][] = [
      ['header', 'sidebar'],
      ['sidebar', 'app'],
      ['chat', 'composer'],
      ['chat', 'rail'],
      ['chat', 'panel'],
      ['panel', 'panel-head'],
      ['header', 'chat'],
    ];
    for (const [a, b] of pairs) expect(get(a)).not.toBe(get(b));
    for (const s of SURFACES) expect(ratio(get('line'), get(s))).toBeGreaterThan(1.1);
  });
  it('dark redefines every colour token', () => {
    expect(Object.keys(themes.dark).sort()).toEqual(Object.keys(light).sort());
  });
});

describe('dark block', () => {
  it('redefines each light colour token', () => {
    const own = Object.keys(tokens(":root[data-theme='dark']"));
    expect(own.sort()).toEqual(Object.keys(light).sort());
  });
});

describe('ratio', () => {
  it('measures white on black as 21:1 and oklch 0.5 grey on white as 6:1', () => {
    expect(ratio('oklch(1 0 0)', 'oklch(0 0 0)')).toBeCloseTo(21, 0);
    expect(ratio('oklch(0.5 0 0)', 'oklch(1 0 0)')).toBeCloseTo(6, 1);
  });
});
