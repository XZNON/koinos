import type { RoomMemberDto, PrincipalRef } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { memberRows, peopleRows } from './member-rows.js';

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

  it('gives the lead edit and remove on explicit members, the lead only roles, and roles on a House row with access fixed', () => {
    const view = memberRows(room, { id: lead.id, isHouseAdmin: false });
    expect(view.canAdd).toBe(true);
    expect(view.rows.map((r) => [r.canEdit, r.canRemove])).toEqual([
      [true, false],
      [true, true],
      [true, false],
    ]);
    expect(view.rows[2]?.accessFixed).toBe(true);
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

  it('lets a House admin manage a leadless shared room, not a private one', () => {
    const shared = { ...room, lead: null };
    const view = memberRows(shared, { id: cy.id, isHouseAdmin: true });
    expect(view.canAdd).toBe(true);
    expect(view.rows.find((r) => r.name === 'Ben')?.canEdit).toBe(true);
    expect(
      memberRows({ ...shared, kind: 'private' }, { id: cy.id, isHouseAdmin: true }).canAdd,
    ).toBe(false);
    expect(memberRows(shared, { id: ben.id, isHouseAdmin: false }).canAdd).toBe(false);
  });
});

describe('peopleRows', () => {
  const agent: PrincipalRef = { ...person(4, 'Helper'), kind: 'agent' };
  const rows = memberRows(
    { ...room, members: [...room.members, member(agent, 'member')] },
    { id: ben.id, isHouseAdmin: false },
  ).rows;
  const names = (r: { name: string }[]) => r.map((x) => x.name);
  it('keeps agents out of the people list while the agents load', () => {
    expect(names(peopleRows(rows, { status: 'pending', ids: new Set() }))).toEqual([
      'Lena',
      'Ben',
      'Cy',
    ]);
  });
  it('lists an agent when the agents query failed', () => {
    expect(names(peopleRows(rows, { status: 'error', ids: new Set() }))).toContain('Helper');
  });
  it('leaves out the agents the query returned', () => {
    expect(names(peopleRows(rows, { status: 'success', ids: new Set([agent.id]) }))).not.toContain(
      'Helper',
    );
  });
});
