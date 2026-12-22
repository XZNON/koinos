import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { check } from '../authz/check.js';
import { authorizeHouse } from '../authz/load.js';
import { isKoinosError } from '../errors.js';

/**
 * Whether `actor` may create the places a space proposal asks for, by hand, today (DN-6): a new House
 * needs `house.create`; rooms in an existing House need `house.read` and `room.create:room` there.
 * The same checks the Admin path makes; `forbidden` and `not_found` both mean no.
 */
export async function canCreate(
  db: Db,
  actor: Actor,
  target: { houseId: string | null },
): Promise<boolean> {
  try {
    if (target.houseId === null) {
      check(actor, 'house.create', { kind: 'workspace', workspaceId: actor.workspaceId });
    } else {
      const house = await authorizeHouse(db, actor, target.houseId, 'house.read');
      check(actor, 'room.create:room', house);
    }
    return true;
  } catch (e) {
    if (isKoinosError(e, 'forbidden') || isKoinosError(e, 'not_found')) return false;
    throw e;
  }
}
