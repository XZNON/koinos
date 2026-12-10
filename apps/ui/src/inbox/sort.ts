import type { NotificationDto } from '@koinos/contracts';

/** Priority (P0 first), then newest first (ruling 12). Ids are uuid v7, so id order is time order. */
export function sortNotifications(items: readonly NotificationDto[]): NotificationDto[] {
  return [...items].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

/** Merges a poll's new items into the list by id; a changed item replaces the old one. */
export function mergeNotifications(
  old: readonly NotificationDto[],
  incoming: readonly NotificationDto[],
): NotificationDto[] {
  const byId = new Map(old.map((n) => [n.id, n]));
  for (const item of incoming) byId.set(item.id, item);
  return sortNotifications([...byId.values()]);
}

export interface BellView {
  /** Text next to the bell; empty when nothing is unread. */
  label: string;
  /** The red P0 badge (10 §1); empty when there is no P0. */
  p0Label: string;
  hasP0: boolean;
}

export function bellView(unreadCount: number, p0Count: number): BellView {
  const cap = (n: number) => (n > 99 ? '99+' : String(n));
  return {
    label: unreadCount > 0 ? cap(unreadCount) : '',
    p0Label: p0Count > 0 ? cap(p0Count) : '',
    hasP0: p0Count > 0,
  };
}

/** What an inbox row says: subject kind and room name only (INV-26, ruling 11). */
export function notificationLine(n: Pick<NotificationDto, 'subjectKind' | 'roomName'>): string {
  const subject = n.subjectKind.replaceAll('_', ' ');
  return n.roomName ? `${subject} in ${n.roomName}` : subject;
}
