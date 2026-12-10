import { MAX_ADDRESSED_AGENTS } from '@koinos/contracts';
import type { PrincipalRef, RoomDto } from '@koinos/contracts';

export interface Mentionable {
  id: string;
  name: string;
}

/** Agents of the room: its agent members plus its master (06 R2). Nothing else can be addressed. */
export function mentionables(room: Pick<RoomDto, 'members' | 'master'>): Mentionable[] {
  const seen = new Map<string, Mentionable>();
  const add = (p: PrincipalRef) => {
    if (p.kind === 'agent' && !seen.has(p.id)) seen.set(p.id, { id: p.id, name: p.displayName });
  };
  for (const member of room.members) add(member.principal);
  if (room.master) add(room.master);
  return [...seen.values()];
}

const isNameChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_-]/u.test(c);

/**
 * Agent ids named by `@name` in the text, first mention first, deduplicated. Names match
 * case-insensitively, longest first (so "Front End" beats "Front"), and only at a word boundary.
 * Unknown names resolve to nothing.
 */
export function parseMentions(text: string, candidates: readonly Mentionable[]): string[] {
  const byLength = [...candidates].sort((a, b) => b.name.length - a.name.length);
  const lower = text.toLowerCase();
  const found: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '@' || isNameChar(text[i - 1])) continue;
    for (const c of byLength) {
      const name = c.name.toLowerCase();
      if (lower.startsWith(name, i + 1) && !isNameChar(text[i + 1 + name.length])) {
        if (!found.includes(c.id)) found.push(c.id);
        i += name.length;
        break;
      }
    }
  }
  return found;
}

/** The partial name being typed right after an `@` at the caret, or null. */
export function activeQuery(text: string, caret: number): string | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0 || isNameChar(before[at - 1])) return null;
  const query = before.slice(at + 1);
  return /^[\p{L}\p{N}_ -]*$/u.test(query) && query.length <= 40 ? query : null;
}

export function suggest(query: string, candidates: readonly Mentionable[]): Mentionable[] {
  const q = query.toLowerCase();
  return candidates.filter((c) => c.name.toLowerCase().startsWith(q));
}

/** Replaces the `@query` at the caret with `@Name `. */
export function insertMention(
  text: string,
  caret: number,
  name: string,
): { text: string; caret: number } {
  const at = text.slice(0, caret).lastIndexOf('@');
  const inserted = `@${name} `;
  return { text: text.slice(0, at) + inserted + text.slice(caret), caret: at + inserted.length };
}

/** Typed mentions plus picker selections, deduplicated. */
export function addressedIds(
  text: string,
  selected: readonly string[],
  candidates: readonly Mentionable[],
): string[] {
  return [...new Set([...parseMentions(text, candidates), ...selected])];
}

/** The picker refuses a 4th agent (10 §2: at most 3). */
export function canSelect(current: readonly string[], id: string): boolean {
  return current.includes(id) || current.length < MAX_ADDRESSED_AGENTS;
}

export function toggleSelection(current: readonly string[], id: string): string[] {
  if (current.includes(id)) return current.filter((x) => x !== id);
  return canSelect(current, id) ? [...current, id] : [...current];
}
