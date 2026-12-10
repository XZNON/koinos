import { describe, expect, it } from 'vitest';
import { adfToPlainText, fingerprintAdf, fingerprintMarkdown, markdownToAdf } from './adf.js';

describe('markdownToAdf (09 §3.3)', () => {
  it('maps the supported constructs deterministically', () => {
    const md = [
      '# Title',
      '',
      'Some **bold**, *em*, `code` and [a link](https://example.com).',
      '',
      '- one',
      '- two',
      '',
      '1. first',
      '2. second',
      '',
      '```ts',
      'const a = 1;',
      '```',
    ].join('\n');
    const adf = markdownToAdf(md);
    expect(adf).toEqual(markdownToAdf(md));
    expect(adf.content.map((n) => n.type)).toEqual([
      'heading',
      'paragraph',
      'bulletList',
      'orderedList',
      'codeBlock',
    ]);
    const para = adf.content[1]?.content ?? [];
    expect(para.map((n) => n.marks?.[0]?.type)).toEqual([
      undefined,
      'strong',
      undefined,
      'em',
      undefined,
      'code',
      undefined,
      'link',
      undefined,
    ]);
  });

  it('turns anything else into plain text', () => {
    const adf = markdownToAdf('| a | b |\n> quote ~~x~~');
    expect(adf.content).toHaveLength(1);
    expect(adf.content[0]?.type).toBe('paragraph');
    expect(adfToPlainText(adf)).toContain('| a | b | > quote ~~x~~');
  });

  it('gives our ADF and a whitespace-normalized copy as Jira returns it the same fingerprint', () => {
    const ours = markdownToAdf('Hello   world\n\n- item');
    const theirs = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: ' item ' }] }],
            },
          ],
        },
      ],
    };
    expect(fingerprintAdf(theirs)).toBe(fingerprintAdf(ours));
    expect(fingerprintMarkdown('Hello world')).not.toBe(fingerprintMarkdown('Hello there'));
  });
});
