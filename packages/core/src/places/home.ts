import type { HomeDto } from '@koinos/contracts';
import type { Db } from '@koinos/db';
import type { Actor } from '../authz/actor.js';
import { KoinosError } from '../errors.js';
import { listNotifications } from '../notifications/read.js';
import { listHandoffs } from '../handoffs/read.js';
import { listHouses } from './houses.js';
import { listMyTasks } from '../tasks/read.js';
import { listRooms } from './rooms.js';

const HOME_INBOX_ITEMS = 5;

/**
 * `GET /home`: the actor's Home room, the top of the inbox (P0 first), and each House with the
 * rooms the actor reaches, ask-only ones included (ruling 10). `openHandoffs` are the actor's open handoffs.
 */
export async function getHome(db: Db, actor: Actor): Promise<HomeDto> {
  const home = await db
    .selectFrom('room')
    .select('id')
    .where('workspace_id', '=', actor.workspaceId)
    .where('kind', '=', 'home')
    .where('owner_principal_id', '=', actor.principalId)
    .executeTakeFirst();
  if (!home) throw new KoinosError('not_found', 'Not found');
  const inbox = await listNotifications(db, actor, {}, HOME_INBOX_ITEMS);
  const houses: HomeDto['houses'] = [];
  for (const house of await listHouses(db, actor)) {
    houses.push({ house, rooms: await listRooms(db, actor, { houseId: house.id }) });
  }
  return {
    homeRoomId: home.id,
    inbox: inbox.items,
    myTasks: await listMyTasks(db, actor),
    openHandoffs: await listHandoffs(db, actor),
    houses,
  };
}
