import { describe, expect, it } from 'vitest';
import {
  decideOp,
  type GrantFact,
  type HouseFacts,
  type RoomFacts,
  type Verdict,
} from './access.js';

const room = (over: Partial<RoomFacts>): RoomFacts => ({
  kind: 'room',
  workspaceId: 'ws',
  principalWorkspaceId: 'ws',
  principalId: 'me',
  principalActsFor: null,
  roomKind: 'room',
  ownerPrincipalId: null,
  leadPrincipalId: 'lead',
  membership: 'direct',
  grant: { level: 'explicit', isAdmin: false },
  ...over,
});
const house = (isWorkspaceAdmin: boolean, grant: GrantFact | null): HouseFacts => ({
  kind: 'house',
  workspaceId: 'ws',
  principalWorkspaceId: 'ws',
  isWorkspaceAdmin,
  grant,
});
const full: GrantFact = { level: 'full', isAdmin: false };
const explicit: GrantFact = { level: 'explicit', isAdmin: false };
const houseAdmin: GrantFact = { level: 'explicit', isAdmin: true };

describe('DN-6 who may do what', () => {
  it('house.create: workspace admin only', () => {
    const ws = (isWorkspaceAdmin: boolean): Verdict =>
      decideOp('house.create', {
        kind: 'workspace',
        workspaceId: 'ws',
        principalWorkspaceId: 'ws',
        isWorkspaceAdmin,
      });
    expect(ws(true)).toBe('allow');
    expect(ws(false)).toBe('forbidden');
  });

  it('workspace.settings.set: workspace admin only; another workspace is not_found', () => {
    const ws = (isWorkspaceAdmin: boolean, workspaceId = 'ws'): Verdict =>
      decideOp('workspace.settings.set', {
        kind: 'workspace',
        workspaceId,
        principalWorkspaceId: 'ws',
        isWorkspaceAdmin,
      });
    expect(ws(true)).toBe('allow');
    expect(ws(false)).toBe('forbidden');
    expect(ws(true, 'other')).toBe('not_found');
  });

  it('room.create:room and :workroom need a House admin or a full grant', () => {
    for (const op of ['room.create:room', 'room.create:workroom'] as const) {
      expect(decideOp(op, house(false, full))).toBe('allow');
      expect(decideOp(op, house(false, houseAdmin))).toBe('allow');
      expect(decideOp(op, house(false, explicit))).toBe('forbidden');
      expect(decideOp(op, house(true, null))).toBe('forbidden');
      expect(decideOp(op, house(false, null))).toBe('not_found');
    }
  });

  it('room.create:private: any holder of a grant in the House (ruling 4)', () => {
    expect(decideOp('room.create:private', house(false, full))).toBe('allow');
    expect(decideOp('room.create:private', house(false, explicit))).toBe('allow');
    expect(decideOp('room.create:private', house(true, null))).toBe('forbidden');
    expect(decideOp('room.create:private', house(false, null))).toBe('not_found');
  });

  it('house.grants.set: workspace admin or House admin', () => {
    expect(decideOp('house.grants.set', house(true, null))).toBe('allow');
    expect(decideOp('house.grants.set', house(false, houseAdmin))).toBe('allow');
    expect(decideOp('house.grants.set', house(false, explicit))).toBe('forbidden');
    expect(decideOp('house.grants.set', house(false, null))).toBe('not_found');
  });

  it('house.read: a grant or the workspace admin', () => {
    expect(decideOp('house.read', house(true, null))).toBe('allow');
    expect(decideOp('house.read', house(false, explicit))).toBe('allow');
    expect(decideOp('house.read', house(false, null))).toBe('not_found');
  });

  it('room.update and room.members.set: the lead allows, another reader is forbidden, a non-reader is not_found', () => {
    for (const op of ['room.update', 'room.members.set'] as const) {
      expect(decideOp(op, room({ principalId: 'lead' }))).toBe('allow');
      expect(decideOp(op, room({}))).toBe('forbidden');
      expect(decideOp(op, room({ membership: null, grant: null }))).toBe('not_found');
      expect(decideOp(op, room({ membership: 'ask_only' }))).toBe('not_found');
    }
  });

  it('a Home is never changed: its owner is forbidden', () => {
    const home = room({
      roomKind: 'home',
      ownerPrincipalId: 'me',
      leadPrincipalId: null,
      grant: null,
    });
    expect(decideOp('room.members.set', home)).toBe('forbidden');
    expect(decideOp('room.members.remove', { ...home, targetPrincipalId: 'me' })).toBe('forbidden');
    expect(decideOp('room.update', home)).toBe('forbidden');
    expect(decideOp('room.members.set', { ...home, principalId: 'other' })).toBe('not_found');
  });

  it('room.members.remove: the lead or a House admin, or the member themselves (ruling 17)', () => {
    const t = { targetPrincipalId: 'someone' };
    expect(decideOp('room.members.remove', room({ principalId: 'lead', ...t }))).toBe('allow');
    expect(decideOp('room.members.remove', room({ grant: houseAdmin, ...t }))).toBe('allow');
    expect(decideOp('room.members.remove', room({ ...t }))).toBe('forbidden');
    expect(decideOp('room.members.remove', room({ targetPrincipalId: 'me' }))).toBe('allow');
  });

  it('room.members.remove: an ask_only row holder may remove themselves, another may not', () => {
    const ask = room({ membership: 'ask_only', grant: null });
    expect(decideOp('room.members.remove', { ...ask, targetPrincipalId: 'me' })).toBe('allow');
    expect(decideOp('room.members.remove', { ...ask, targetPrincipalId: 'x' })).toBe('not_found');
  });

  it('principal.list is open to any authenticated actor', () => {
    expect(
      decideOp('principal.list', {
        kind: 'workspace',
        workspaceId: 'ws',
        principalWorkspaceId: 'ws',
        isWorkspaceAdmin: false,
      }),
    ).toBe('allow');
  });
});
