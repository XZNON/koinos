import type { HomeDto } from '@koinos/contracts';

type Destination = {
  name: string;
  to: string;
  kind: 'Home' | 'Inbox' | 'Help' | 'Settings' | 'Admin' | 'House' | 'Room' | 'Private';
  context?: string;
};

/** Mirror the links in Nav. Search runs on the current response only. */
export function destinations(houses: HomeDto['houses'], admin: boolean, query: string) {
  const items: Destination[] = [
    { name: 'Home', to: '/home', kind: 'Home' },
    { name: 'Inbox', to: '/inbox', kind: 'Inbox' },
  ];
  for (const { house, rooms } of houses) {
    items.push({ name: house.name, to: '/houses/' + house.id, kind: 'House' });
    for (const room of rooms) {
      if (room.access === 'direct')
        items.push({
          name: room.name,
          to: '/rooms/' + room.id,
          kind: room.kind === 'private' ? 'Private' : 'Room',
          context: house.name,
        });
    }
  }
  items.push(
    { name: 'Settings', to: '/settings', kind: 'Settings' },
    { name: 'Help', to: '/help', kind: 'Help' },
  );
  if (admin) items.push({ name: 'Admin', to: '/admin', kind: 'Admin' });
  const terms = query.toLowerCase().trim().split(/\s+/);
  return items.filter((item) => {
    const text = [item.name, item.kind, item.context].join(' ').toLowerCase();
    return terms.every((word) => text.includes(word));
  });
}
