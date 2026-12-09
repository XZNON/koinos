import { describe, expect, it } from 'vitest';
import { type RoomViewInput, roomView } from './room-view.js';

const base: RoomViewInput = {
  roomNotFound: false,
  messagesNotFound: false,
  roomFailed: false,
  messagesFailed: false,
  loading: false,
  pollStatus: 'live',
};

describe('roomView', () => {
  it('a 404 on first load of the room is the not-found page', () => {
    expect(roomView({ ...base, roomNotFound: true, roomFailed: true })).toBe('not_found');
  });

  it('a 404 on first load of the messages is the not-found page', () => {
    expect(roomView({ ...base, messagesNotFound: true, messagesFailed: true })).toBe('not_found');
  });

  it('a feed 404 during polling says access was lost', () => {
    expect(roomView({ ...base, pollStatus: 'no_access' })).toBe('lost_access');
  });

  it('other failures, loading and ready are distinct', () => {
    expect(roomView({ ...base, roomFailed: true })).toBe('failed');
    expect(roomView({ ...base, loading: true })).toBe('loading');
    expect(roomView(base)).toBe('ready');
  });
});
