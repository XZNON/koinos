import { SaveDraftInput } from '@koinos/contracts';
import { bridgeSaveDraft } from '@koinos/core';
import type { Tool } from './index.js';

export const saveDraftTool: Tool = {
  name: 'save_draft',
  description:
    'Save a Markdown draft in this room (a new draft or the next revision). The draft is labelled as yours and nobody is notified. Saving never sends anything. Use base_rev_no 0 with a title for a new draft.',
  inputSchema: {
    type: 'object',
    properties: {
      artifact_id: { type: 'string', format: 'uuid' },
      title: { type: 'string', maxLength: 200 },
      base_rev_no: { type: 'integer', minimum: 0 },
      body: { type: 'string', minLength: 1 },
      based_on_decision_revision_ids: { type: 'array', items: { type: 'string' } },
      cites_publication_ids: { type: 'array', items: { type: 'string' } },
    },
    required: ['base_rev_no', 'body'],
  },
  call: ({ db, auth, args, callId }) =>
    bridgeSaveDraft(db, auth, SaveDraftInput.parse(args), callId),
};
