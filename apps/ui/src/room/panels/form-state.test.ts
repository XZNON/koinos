import { describe, expect, it } from 'vitest';
import { formState } from './form-state.js';

describe('formState', () => {
  it('keeps an opened form, hidden, while the viewer may not create', () => {
    expect(formState(true, true)).toBe('open');
    expect(formState(true, false)).toBe('kept');
    expect(formState(true, true)).toBe('open');
  });
  it('is closed until opened, whatever the authority', () => {
    expect(formState(false, true)).toBe('closed');
    expect(formState(false, false)).toBe('closed');
  });
});
