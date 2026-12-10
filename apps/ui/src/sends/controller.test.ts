import { describe, expect, it } from 'vitest';
import { isController } from './controller.js';

describe('isController', () => {
  it('is true only when the server-computed controller is the viewer', () => {
    expect(isController({ controller: { id: 'me' } }, 'me')).toBe(true);
    expect(isController({ controller: { id: 'other' } }, 'me')).toBe(false);
  });
  it('is false for a room without a controller, before load, or without a session', () => {
    expect(isController({ controller: null }, 'me')).toBe(false);
    expect(isController(undefined, 'me')).toBe(false);
    expect(isController({ controller: { id: 'me' } }, undefined)).toBe(false);
  });
});
