import type { Db } from '@koinos/db';
import { sql } from 'kysely';
import { houseGrantHolders, roomReaders } from '../authz/audience.js';
import type { JudgmentSubject } from './subjects.js';
import { MAX_SUBJECT_CHARS } from './untrusted.js';

export const MAX_CANDIDATES = 5;

export interface Candidate {
  decisionId: string;
  revisionId: string;
  key: string;
  revNo: number;
  value: string;
}

/**
 * Up to 5 approved decision heads for a conflict check (08 §6), ranked by full-text match against
 * the subject (ruling 10: `english`, OR of the subject's lexemes, rank > 0, ties by key).
 *
 * I-1: the model sees only text every reader of the subject room may read. The subject room's
 * own decisions qualify. A house-scope decision of another room of the House qualifies only when
 * every reader of the subject room holds a House grant (ruling 4, #37 ruling 3). Publications'
 * cited decisions are never candidates.
 */
export async function conflictCandidates(db: Db, subject: JudgmentSubject): Promise<Candidate[]> {
  let includeHouse = false;
  if (subject.houseId) {
    const readers = (await roomReaders(db, [subject.roomId])).get(subject.roomId) ?? new Set();
    const holders = await houseGrantHolders(db, subject.houseId);
    includeHouse = readers.size > 0 && [...readers].every((p) => holders.has(p));
  }
  const text = subject.text.slice(0, MAX_SUBJECT_CHARS);
  const houseClause = includeHouse
    ? sql`OR (d.release_scope = 'house' AND dr.house_id = ${subject.houseId}::uuid)`
    : sql``;
  const rows = await sql<{
    decision_id: string;
    revision_id: string;
    key: string;
    rev_no: number;
    value: string;
  }>`
    WITH q AS (SELECT replace(plainto_tsquery('english', ${text})::text, ' & ', ' | ')::tsquery AS query)
    SELECT d.id AS decision_id, v.id AS revision_id, d.key, v.rev_no, v.value
    FROM decision d
    JOIN room dr ON dr.id = d.room_id
    JOIN decision_revision v ON v.decision_id = d.id AND v.status = 'approved', q
    WHERE d.workspace_id = ${subject.workspaceId}
      AND (d.room_id = ${subject.roomId} ${houseClause})
      AND ts_rank_cd(to_tsvector('english', d.key || ' ' || v.value), q.query) > 0
    ORDER BY ts_rank_cd(to_tsvector('english', d.key || ' ' || v.value), q.query) DESC, d.key, d.id
    LIMIT ${MAX_CANDIDATES}`.execute(db);
  return rows.rows.map((r) => ({
    decisionId: r.decision_id,
    revisionId: r.revision_id,
    key: r.key,
    revNo: r.rev_no,
    value: r.value,
  }));
}
