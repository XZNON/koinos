import { describe, expect, it } from 'vitest';
import { decideOp, decideRoomAccess, type RoomFacts, type Verdict } from './access.js';

const base: RoomFacts = {
  kind: 'room',
  workspaceId: 'ws-a',
  principalWorkspaceId: 'ws-a',
  principalId: 'me',
  principalActsFor: null,
  roomKind: 'room',
  ownerPrincipalId: null,
  leadPrincipalId: 'lead',
  membership: null,
  grant: null,
};
const facts = (over: Partial<RoomFacts>): RoomFacts => ({ ...base, ...over });

type Row = [string, RoomFacts, Verdict, Verdict, Verdict];

// [situation, facts, read, ask, post]
const MATRIX: Row[] = [
  [
    'full grant, room',
    facts({ grant: { level: 'full', isAdmin: false } }),
    'allow',
    'allow',
    'allow',
  ],
  [
    'full grant, workroom',
    facts({ roomKind: 'workroom', grant: { level: 'full', isAdmin: false } }),
    'allow',
    'allow',
    'allow',
  ],
  [
    'full grant, private without a row',
    facts({ roomKind: 'private', grant: { level: 'full', isAdmin: true } }),
    'not_found',
    'not_found',
    'not_found',
  ],
  [
    'full grant, private with a row',
    facts({ roomKind: 'private', membership: 'direct', grant: { level: 'full', isAdmin: false } }),
    'allow',
    'allow',
    'allow',
  ],
  [
    'explicit grant without a row',
    facts({ grant: { level: 'explicit', isAdmin: false } }),
    'not_found',
    'not_found',
    'not_found',
  ],
  [
    'explicit grant with a direct row',
    facts({ membership: 'direct', grant: { level: 'explicit', isAdmin: false } }),
    'allow',
    'allow',
    'allow',
  ],
  [
    'explicit grant with an ask_only row',
    facts({ membership: 'ask_only', grant: { level: 'explicit', isAdmin: false } }),
    'not_found',
    'allow',
    'forbidden',
  ],
  [
    'private with a direct row',
    facts({ roomKind: 'private', membership: 'direct' }),
    'allow',
    'allow',
    'allow',
  ],
  ['private without a row', facts({ roomKind: 'private' }), 'not_found', 'not_found', 'not_found'],
  [
    'private with an ask_only row',
    facts({ roomKind: 'private', membership: 'ask_only' }),
    'not_found',
    'allow',
    'forbidden',
  ],
  [
    'own Home',
    facts({ roomKind: 'home', ownerPrincipalId: 'me', membership: 'direct' }),
    'allow',
    'allow',
    'allow',
  ],
  [
    "the owner's agent with a row in a Home",
    facts({
      roomKind: 'home',
      ownerPrincipalId: 'owner',
      principalActsFor: 'owner',
      membership: 'direct',
    }),
    'allow',
    'allow',
    'allow',
  ],
  [
    "another person's Home with a row",
    facts({ roomKind: 'home', ownerPrincipalId: 'owner', membership: 'direct' }),
    'not_found',
    'not_found',
    'not_found',
  ],
  [
    "the owner's agent without a row",
    facts({ roomKind: 'home', ownerPrincipalId: 'owner', principalActsFor: 'owner' }),
    'not_found',
    'not_found',
    'not_found',
  ],
  ['no grant, no row', facts({}), 'not_found', 'not_found', 'not_found'],
];

describe('INV-03 access matrix (full, explicit, private, home, ask_only) x (read, ask, post)', () => {
  it.each(MATRIX)('%s', (_name, f, read, ask, post) => {
    expect(decideOp('room.read', f)).toBe(read);
    expect(decideOp('room.ask', f)).toBe(ask);
    expect(decideOp('room.post', f)).toBe(post);
  });
});

describe('INV-03 organization membership', () => {
  it('INV-03 organization membership alone grants nothing: a workspace admin has no say in access', () => {
    // The facts carry no admin flag for rooms at all: a workspace admin without a grant or row is
    // the "no grant, no row" situation on every cell.
    const f = facts({});
    for (const op of ['room.read', 'room.ask', 'room.post'] as const) {
      expect(decideOp(op, f)).toBe('not_found');
    }
    expect(decideOp('room.update', f)).toBe('not_found');
    expect(decideOp('room.members.set', f)).toBe('not_found');
  });

  it('INV-03 a full grant never opens a private room without a row', () => {
    const f = facts({ roomKind: 'private', grant: { level: 'full', isAdmin: true } });
    expect(decideRoomAccess(f)).toEqual({ access: null, via: null });
  });

  it('INV-03 a Home allows only its owner and the owner agents', () => {
    const someone = facts({ roomKind: 'home', ownerPrincipalId: 'owner', membership: 'direct' });
    expect(decideRoomAccess(someone).access).toBeNull();
    expect(decideRoomAccess({ ...someone, principalId: 'owner' }).access).toBe('direct');
  });

  it('a full grant wins over an ask_only row (ruling 2)', () => {
    const f = facts({ membership: 'ask_only', grant: { level: 'full', isAdmin: false } });
    expect(decideRoomAccess(f)).toEqual({ access: 'direct', via: 'member' });
  });

  it('via is house for a full grant without a row and member for a row', () => {
    expect(decideRoomAccess(facts({ grant: { level: 'full', isAdmin: false } })).via).toBe('house');
    expect(decideRoomAccess(facts({ membership: 'direct' })).via).toBe('member');
  });

  it('INV-02 facts from another workspace give not_found', () => {
    const f = facts({
      workspaceId: 'ws-b',
      membership: 'direct',
      grant: { level: 'full', isAdmin: true },
    });
    expect(decideOp('room.read', f)).toBe('not_found');
    expect(decideOp('room.post', f)).toBe('not_found');
    expect(
      decideOp('house.read', {
        kind: 'house',
        workspaceId: 'ws-b',
        principalWorkspaceId: 'ws-a',
        isWorkspaceAdmin: true,
        grant: null,
      }),
    ).toBe('not_found');
  });
});
