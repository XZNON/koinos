import { createHash } from 'node:crypto';

/** One ADF node, reduced to what the 09 §3.3 subset produces. */
export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
}
export interface AdfDoc {
  version: 1;
  type: 'doc';
  content: AdfNode[];
}

type Mark = NonNullable<AdfNode['marks']>[number];

const text = (value: string, marks: Mark[] = []): AdfNode => ({
  type: 'text',
  text: value,
  ...(marks.length ? { marks } : {}),
});

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\([^)\s]+\))/g;

/** Inline code, strong, em and links; anything else stays plain text (09 §3.3). */
function inline(src: string): AdfNode[] {
  const out: AdfNode[] = [];
  let last = 0;
  for (const m of src.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text(src.slice(last, at)));
    const [token] = m;
    if (m[1]) out.push(text(token.slice(1, -1), [{ type: 'code' }]));
    else if (m[2]) out.push(text(token.slice(2, -2), [{ type: 'strong' }]));
    else if (m[3]) out.push(text(token.slice(1, -1), [{ type: 'em' }]));
    else {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      out.push(
        link?.[1] && link[2]
          ? text(link[1], [{ type: 'link', attrs: { href: link[2] } }])
          : text(token),
      );
    }
    last = at + token.length;
  }
  if (last < src.length) out.push(text(src.slice(last)));
  return out;
}

const paragraph = (src: string): AdfNode => ({ type: 'paragraph', content: inline(src) });
const BULLET = /^\s*[-*]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;

/**
 * Markdown to ADF in the 09 §3.3 subset: paragraphs, headings 1 to 3, bullet and ordered lists,
 * code blocks, inline code, strong, em, links. Deterministic: the same text gives the same JSON.
 */
export function markdownToAdf(markdown: string): AdfDoc {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const content: AdfNode[] = [];
  let para: string[] = [];
  const flush = (): void => {
    if (para.length) content.push(paragraph(para.join(' ')));
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const fence = /^```\s*(\S*)\s*$/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? '')) {
        code.push(lines[i] ?? '');
        i += 1;
      }
      content.push({
        type: 'codeBlock',
        ...(fence[1] ? { attrs: { language: fence[1] } } : {}),
        content: code.length ? [text(code.join('\n'))] : [],
      });
      continue;
    }
    const heading = /^(#{1,3})\s+(.*\S)\s*$/.exec(line);
    if (heading?.[1] && heading[2] !== undefined) {
      flush();
      content.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: inline(heading[2]),
      });
      continue;
    }
    const listKind = BULLET.test(line) ? 'bulletList' : ORDERED.test(line) ? 'orderedList' : null;
    if (listKind) {
      flush();
      const pattern = listKind === 'bulletList' ? BULLET : ORDERED;
      const items: AdfNode[] = [];
      while (i < lines.length && pattern.test(lines[i] ?? '')) {
        const item = pattern.exec(lines[i] ?? '')?.[1] ?? '';
        items.push({ type: 'listItem', content: [paragraph(item)] });
        i += 1;
      }
      i -= 1;
      content.push({ type: listKind, content: items });
      continue;
    }
    if (line.trim() === '') flush();
    else para.push(line.trim());
  }
  flush();
  return { version: 1, type: 'doc', content };
}

/** The text nodes of an ADF value, blocks separated by a space. Unknown shapes give ''. */
export function adfToPlainText(adf: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const n = node as AdfNode;
    if (n.type === 'text' && typeof n.text === 'string') parts.push(n.text);
    else if (n.type === 'hardBreak') parts.push(' ');
    if (Array.isArray(n.content)) {
      for (const child of n.content) walk(child);
      parts.push(' ');
    }
  };
  walk(adf);
  return parts.join('');
}

export const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** `sha256(collapseWhitespace(adfToPlainText(adf)))` as hex (09 §3.3). */
export function fingerprintAdf(adf: unknown): string {
  return createHash('sha256')
    .update(collapseWhitespace(adfToPlainText(adf)))
    .digest('hex');
}

/** The fingerprint of the ADF our own conversion makes of `markdown`. */
export const fingerprintMarkdown = (markdown: string): string =>
  fingerprintAdf(markdownToAdf(markdown));

export const MAX_BODY_BYTES = 32 * 1024;
