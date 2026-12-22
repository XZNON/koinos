import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// The site serves `public/` at its root, so these copies are what /llms.txt and /llms-full.txt return.
describe('llms files served by the site', () => {
  it('/llms.txt equals the llms.txt at the repository root', () => {
    expect(read('../public/llms.txt')).toBe(read('../../../llms.txt'));
  });

  it('/llms-full.txt equals docs/llms-full.md', () => {
    expect(read('../public/llms-full.txt')).toBe(read('../../../docs/llms-full.md'));
  });

  it('llms.txt follows the convention: H1, summary blockquote, link sections', () => {
    const text = read('../../../llms.txt');
    expect(text.startsWith('# Koinos\n')).toBe(true);
    expect(text).toMatch(/\n> .+/);
    expect(text).toMatch(/\n## Guide\n/);
  });
});
