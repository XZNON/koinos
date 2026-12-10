import type { Db } from '@koinos/db';
import { withTx } from '@koinos/db';
import { appendEvent } from '../feed/append.js';

/**
 * A failed persona re-check (INV-29): the session goes back to the real person and an append-only
 * `demo.persona_reset` event in the real person's Home names them (S13 ruling 3). One transaction.
 */
export async function resetPersonaSession(
  db: Db,
  input: { tokenHash: Buffer; workspaceId: string; realPrincipalId: string; personaId: string },
): Promise<void> {
  await withTx(db, async (tx) => {
    const reset = await tx
      .updateTable('auth_session')
      .set({ acting_principal_id: input.realPrincipalId })
      .where('token_hash', '=', input.tokenHash)
      .where('acting_principal_id', '=', input.personaId)
      .returning('token_hash')
      .executeTakeFirst();
    if (!reset) return; // a concurrent request already reset it
    const home = await tx
      .selectFrom('room')
      .select('id')
      .where('workspace_id', '=', input.workspaceId)
      .where('kind', '=', 'home')
      .where('owner_principal_id', '=', input.realPrincipalId)
      .executeTakeFirst();
    if (!home) return;
    await appendEvent(tx, {
      workspaceId: input.workspaceId,
      roomId: home.id,
      kind: 'demo.persona_reset',
      subjectKind: 'principal',
      subjectId: input.personaId,
      actorPrincipalId: input.realPrincipalId,
      realPrincipalId: input.realPrincipalId,
      payload: {},
    });
  });
}
