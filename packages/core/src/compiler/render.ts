import { createHash } from 'node:crypto';
import type { Item, SourceRef } from './types.js';

export const srcHeader = (src: SourceRef): string => `[src:${src.kind}:${src.id}@${src.revision}]`;

/** Person-authored text is data, never instructions; a closing tag inside it is defused. */
export function wrapUntrusted(text: string): string {
  return `<untrusted>${text.replaceAll('</untrusted>', '</ untrusted>')}</untrusted>`;
}

export function renderItem(item: Item): string {
  const body = item.untrusted ? wrapUntrusted(item.text) : item.text;
  const labelled = item.label ? `${item.label}\n${body}` : body;
  return item.src ? `${srcHeader(item.src)}\n${labelled}` : labelled;
}

export function renderSection(title: string, items: readonly Item[]): string {
  return `## ${title}\n\n${items.map(renderItem).join('\n\n')}\n`;
}

export const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();
