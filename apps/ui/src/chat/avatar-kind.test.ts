import { describe, expect, it } from 'vitest';
import { avatarKind } from './avatar-kind.js';

describe('avatarKind', () => {
  it('maps principal kinds to avatars', () => {
    expect(avatarKind({ kind: 'user' })).toBe('person');
    expect(avatarKind({ kind: 'agent' })).toBe('agent');
    expect(avatarKind({ kind: 'external_agent' })).toBe('agent');
    expect(avatarKind({ kind: 'system' })).toBe('system');
  });
});
