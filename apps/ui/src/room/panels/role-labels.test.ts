import { RoomRole } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { ROLE_INFO, roleLabel } from './role-labels.js';

describe('role labels', () => {
  it('words every room role of the contract', () => {
    for (const role of RoomRole.options) {
      expect(ROLE_INFO[role].label).not.toMatch(/_/);
      expect(ROLE_INFO[role].description).toMatch(/\.$/);
    }
    expect(roleLabel('backup_reviewer')).toBe('Backup reviewer');
    expect(roleLabel('override_stale')).toBe('Override stale');
  });
});
