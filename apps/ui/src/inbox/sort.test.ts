import type { NotificationDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { bellView, mergeNotifications, notificationLine, sortNotifications } from './sort.js';

const n = (id: string, priority: 0 | 1 | 2 | 3, createdAt: string): NotificationDto => ({
  id,
  priority,
  kind: 'x',
  state: 'created',
  roomId: null,
  subjectKind: 'task',
  subjectId: '00000000-0000-4000-8000-000000000001',
  roomName: null,
  createdAt,
  seenAt: null,
});

describe('inbox sort', () => {
  it('lists P0 first, then by priority, then newest first', () => {
    const items = [
      n('a', 2, '2026-12-10T10:00:00.000Z'),
      n('b', 0, '2026-12-10T08:00:00.000Z'),
      n('c', 1, '2026-12-10T09:00:00.000Z'),
      n('d', 0, '2026-12-10T09:30:00.000Z'),
      n('e', 2, '2026-12-10T11:00:00.000Z'),
    ];
    expect(sortNotifications(items).map((i) => i.id)).toEqual(['d', 'b', 'c', 'e', 'a']);
  });

  it('does not mutate its input', () => {
    const items = [n('a', 3, '2026-12-10T10:00:00.000Z'), n('b', 0, '2026-12-10T10:00:00.000Z')];
    sortNotifications(items);
    expect(items.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('merges polled items by id and keeps the order', () => {
    const old = [n('a', 1, '2026-12-10T10:00:00.000Z')];
    const seen = { ...n('a', 1, '2026-12-10T10:00:00.000Z'), state: 'seen' as const };
    const merged = mergeNotifications(old, [seen, n('p0', 0, '2026-12-10T10:05:00.000Z')]);
    expect(merged.map((i) => [i.id, i.state])).toEqual([
      ['p0', 'created'],
      ['a', 'seen'],
    ]);
  });
});

describe('bell', () => {
  it('shows the unread count and a separate P0 count', () => {
    expect(bellView(3, 1)).toEqual({ label: '3', p0Label: '1', hasP0: true });
  });
  it('is empty with nothing unread and caps at 99+', () => {
    expect(bellView(0, 0)).toEqual({ label: '', p0Label: '', hasP0: false });
    expect(bellView(150, 120)).toMatchObject({ label: '99+', p0Label: '99+' });
  });
});

describe('notificationLine', () => {
  it('names the subject kind and the room only when it is given', () => {
    expect(notificationLine({ subjectKind: 'reply_request', roomName: 'Plans' })).toBe(
      'reply request in Plans',
    );
    expect(notificationLine({ subjectKind: 'task', roomName: null })).toBe('task');
  });
});
