import { TOOL_NAMES } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import { TOOL_INFO, acceptInfo, routeInfo, toolInfo } from './labels.js';

describe('agent labels', () => {
  it('describes every tool of the contract with a one-line sentence', () => {
    for (const name of TOOL_NAMES) {
      expect(TOOL_INFO[name].label).not.toBe('');
      expect(TOOL_INFO[name].description).toMatch(/\.$/);
    }
  });

  it('falls back to the identifier for an unknown tool, kind or route', () => {
    expect(toolInfo('mystery').label).toBe('mystery');
    expect(acceptInfo('mystery').label).toBe('mystery');
    expect(routeInfo('turns.other').label).toBe('turns.other');
  });

  it('labels the default route in words', () => {
    expect(routeInfo('turns.default').label).toBe('Default for agent turns');
  });
});
