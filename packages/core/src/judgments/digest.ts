import { createHash } from 'node:crypto';
import { canonicalJson } from '../commands/canonical-json.js';

export interface DigestInput {
  workspaceId: string;
  op: string;
  opVersion: number;
  subjectKind: string;
  subjectId: string;
  /** What the model sees: the subject text and the candidate revision ids. */
  input: unknown;
}

/** The cache key of a judgment: identical text in two subjects gets two digests (08 §6). */
export function judgmentDigest(i: DigestInput): Buffer {
  return createHash('sha256').update(canonicalJson(i)).digest();
}
