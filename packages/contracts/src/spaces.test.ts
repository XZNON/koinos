import { describe, expect, it } from 'vitest';
import { PatProposeSpaceInput, ProposeSpaceInput } from './spaces.js';

const room = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  purpose: 'What it is for',
  ...over,
});
const id = '0190a000-0000-7000-8000-000000000001';

describe('ProposeSpaceInput (07, D25)', () => {
  it('accepts one to eight rooms with defaults for people and agents', () => {
    const r = ProposeSpaceInput.parse({ rooms: [room('API')] });
    expect(r.rooms[0]).toMatchObject({ members: [], agents: [] });
    const eight = Array.from({ length: 8 }, (_, i) => room(`R${i}`));
    expect(ProposeSpaceInput.safeParse({ house_name: 'Backend', rooms: eight }).success).toBe(true);
  });

  it('rejects zero or nine rooms', () => {
    expect(ProposeSpaceInput.safeParse({ rooms: [] }).success).toBe(false);
    const nine = Array.from({ length: 9 }, (_, i) => room(`R${i}`));
    expect(ProposeSpaceInput.safeParse({ rooms: nine }).success).toBe(false);
  });

  it('needs a purpose of at most 200 characters', () => {
    expect(ProposeSpaceInput.safeParse({ rooms: [{ name: 'API' }] }).success).toBe(false);
    expect(
      ProposeSpaceInput.safeParse({ rooms: [room('API', { purpose: 'x'.repeat(201) })] }).success,
    ).toBe(false);
    expect(
      ProposeSpaceInput.safeParse({ rooms: [room('API', { purpose: 'x'.repeat(200) })] }).success,
    ).toBe(true);
  });

  it('rejects unknown keys, in the input and in a room', () => {
    expect(ProposeSpaceInput.safeParse({ rooms: [room('API')], house_id: id }).success).toBe(false);
    expect(ProposeSpaceInput.safeParse({ rooms: [room('API', { owner: 'me' })] }).success).toBe(
      false,
    );
  });

  it('rejects room names that differ only in case', () => {
    expect(ProposeSpaceInput.safeParse({ rooms: [room('API'), room('api')] }).success).toBe(false);
    expect(ProposeSpaceInput.safeParse({ rooms: [room('API'), room('Service')] }).success).toBe(
      true,
    );
  });

  it('caps people at 20 and agents at 3', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `P${i}`);
    expect(ProposeSpaceInput.safeParse({ rooms: [room('A', { members: many(21) })] }).success).toBe(
      false,
    );
    expect(ProposeSpaceInput.safeParse({ rooms: [room('A', { agents: many(4) })] }).success).toBe(
      false,
    );
  });

  it('the PAT form adds command_key and room_id and keeps the same checks', () => {
    const ok = { command_key: 'abcdefgh-1', room_id: id, rooms: [room('API')] };
    expect(PatProposeSpaceInput.safeParse(ok).success).toBe(true);
    expect(PatProposeSpaceInput.safeParse({ ...ok, room_id: undefined }).success).toBe(false);
    expect(PatProposeSpaceInput.safeParse({ ...ok, rooms: [room('A'), room('a')] }).success).toBe(
      false,
    );
  });
});
