import { CommandKey } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { createCommandKeys } from './command-key.js';

describe('command keys', () => {
  it('INV-24 a retry of the same action reuses the key', () => {
    const keys = createCommandKeys();
    const first = keys.keyFor('hello');
    expect(keys.keyFor('hello')).toBe(first);
  });

  it('INV-24 a new action after success gets a new key', () => {
    const keys = createCommandKeys();
    const first = keys.keyFor('hello');
    keys.complete();
    expect(keys.keyFor('hello')).not.toBe(first);
  });

  it('INV-24 an edited body is a new action, so it gets a new key', () => {
    const keys = createCommandKeys();
    expect(keys.keyFor('a')).not.toBe(keys.keyFor('b'));
  });

  it('generates uuid v7 keys the contract accepts', () => {
    expect(CommandKey.safeParse(createCommandKeys().keyFor('x')).success).toBe(true);
  });
});
