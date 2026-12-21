import type { Item, Section } from '../types.js';

/** A draft's head text is cut to this many characters; `get artifact:<id>` has the rest. */
export const DRAFT_TEXT_MAX_CHARS = 1500;

/**
 * Section 4c: the audience room's most recently changed drafts (reply runs), so an agent asked to
 * revise one has its ID and head revision number. Unpinned: the budget drops the oldest and claims it
 * after the thread. Title, author and text are person or model text and sit inside `<untrusted>`;
 * the ID, the revision number and the cut note are Koinos' own words outside it.
 */
export const roomDraftsSection: Section = {
  name: 'room-drafts',
  title: 'Drafts in this room',
  pinned: false,
  newestFirst: true,
  budgetRank: 5.06,
  build: ({ roomDrafts, toolGrant }) =>
    (roomDrafts ?? []).map((d): Item => {
      const cut = d.body.length > DRAFT_TEXT_MAX_CHARS;
      return {
        src: { kind: 'artifact', id: d.id, revision: d.headRevNo },
        readers: d.readers,
        cites: d.cites,
        label:
          `Draft, artifact ${d.id}, head revision ${d.headRevNo}, ${d.stale ? 'stale' : 'not stale'}.` +
          (toolGrant.includes('save_draft')
            ? ` To revise it, save_draft with artifact_id ${d.id} and base_rev_no ${d.headRevNo}.`
            : '') +
          (cut
            ? ` (text cut to ${DRAFT_TEXT_MAX_CHARS} characters; read all with the koinos get tool, ref "artifact:${d.id}")`
            : ''),
        text: `Title: ${d.title}\nAuthor: ${d.authorName}\n${d.body.slice(0, DRAFT_TEXT_MAX_CHARS)}`,
        untrusted: true,
      };
    }),
};
