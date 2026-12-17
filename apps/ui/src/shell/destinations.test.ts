import { expect, it } from 'vitest';
import { destinations } from './destinations.js';

const houses = [
  {
    house: { id: 'atlas', name: 'Atlas', myGrant: null },
    rooms: [
      {
        id: 'a',
        name: 'Ideas',
        master: null,
        access: 'direct' as const,
        houseId: 'atlas',
        kind: 'private' as const,
        lead: null,
        lastSeq: 0,
      },
      { id: 'b', name: 'Finance', master: null, access: 'ask_only' as const },
    ],
  },
];

it('keeps ask-only rooms out of the switcher and follows the session admin flag', () => {
  const links = destinations(houses, false, '').map((item) => item.to);
  expect(links).toContain('/rooms/a');
  expect(links).not.toContain('/rooms/b');
  expect(links).not.toContain('/admin');
  expect(destinations(houses, true, 'admin').map((item) => item.to)).toEqual(['/admin']);
});

it('matches words across the room and House, and identifies private rooms', () => {
  expect(destinations(houses, false, 'IDE  atL')).toMatchObject([
    { to: '/rooms/a', kind: 'Private', context: 'Atlas' },
  ]);
  expect(destinations(houses, false, 'Finance')).toEqual([]);
  expect(destinations([], false, 'Atlas')).toEqual([]);
});
