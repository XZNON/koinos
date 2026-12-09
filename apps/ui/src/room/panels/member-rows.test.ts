import type { RoomMemberDto, PrincipalRef } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { memberRows } from './member-rows.js';

const person = (n: number, name: string): PrincipalRef => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  kind: 'user',
  displayName: name,
  simulated: false,
  actsFor: null,
});
const lead = person(1, 'Lena');
const ben = person(2, 'Ben');
const cy = person(3, 'Cy');
const member = (principal: PrincipalRef, via: 'member' | 'house'): RoomMemberDto => ({
  principal,
  access: 'direct',
  roles: [],
  via,
});
const room = {
  kind: 'room' as const,
  lead,
  members: [member(lead, 'member'), member(ben, 'member'), member(cy, 'house')],
};

describe('memberRows', () => {
  it('marks full-grant members via House', () => {
    const view = memberRows(room, { id: lead.id, isHouseAdmin: false });
    expect(view.rows.map((r) => [r.name, r.viaHouse])).toEqual([
      ['Lena', false],
      ['Ben', false],
      ['Cy', true],
    ]);
  });

  it('gives the lead edit and remove on explicit members, the lead only roles, and nothing on a House row', () => {
    const view = memberRows(room, { id: lead.id, isHouseAdmin: false });
    expect(view.canAdd).toBe(true);
    expect(view.rows.map((r) => [r.canEdit, r.canRemove])).toEqual([
      [true, false],
      [true, true],
      [false, false],
    ]);
  });

  it('hides lead-only actions from other members', () => {
    const view = memberRows(room, { id: ben.id, isHouseAdmin: false });
    expect(view.canAdd).toBe(false);
    expect(view.rows.some((r) => r.canEdit)).toBe(false);
    // A member may remove themself.
    expect(view.rows.find((r) => r.name === 'Ben')?.canRemove).toBe(true);
    expect(view.rows.find((r) => r.name === 'Lena')?.canRemove).toBe(false);
  });

  it('lets a House admin remove but not edit', () => {
    const view = memberRows(room, { id: cy.id, isHouseAdmin: true });
    expect(view.rows.find((r) => r.name === 'Ben')).toMatchObject({
      canEdit: false,
      canRemove: true,
    });
  });
});
