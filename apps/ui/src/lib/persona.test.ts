import type { PrincipalRef, SessionDto } from '@koinos/contracts';
import { describe, expect, it } from 'vitest';
import {
  amberBarText,
  demoBadgeVisible,
  demoTabVisible,
  switcherOptions,
  switcherVisible,
} from './persona.js';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ref = (n: number, name: string, simulated = false): PrincipalRef => ({
  id: id(n),
  kind: 'user',
  displayName: name,
  simulated,
  actsFor: null,
});
const real = ref(1, 'Dana');
const ben = ref(2, 'Ben', true);
const casey = ref(3, 'Casey', true);
const workspace = { id: id(9), name: 'Checkout', origin: 'standalone' as const, demoMode: true };
const session = (over: Partial<SessionDto> = {}): SessionDto => ({
  actor: real,
  realPrincipal: real,
  workspace,
  isAdmin: true,
  homeRoomId: id(8),
  workspaces: [workspace],
  personaSwitchAvailable: true,
  demoSetupAvailable: false,
  ...over,
});

describe('persona view rules (10 §7)', () => {
  it('INV-29 switcher labels match 10 §7 exactly', () => {
    expect(switcherOptions(session(), [ben, casey])).toEqual([
      { id: null, label: 'You (Dana, as Asha)', selected: true },
      { id: ben.id, label: 'Ben · Simulated', selected: false },
      { id: casey.id, label: 'Casey · Simulated', selected: false },
    ]);
  });

  it('INV-29 the selected option follows the session actor', () => {
    const options = switcherOptions(session({ actor: ben }), [ben, casey]);
    expect(options.map((o) => o.selected)).toEqual([false, true, false]);
  });

  it('INV-29 amber bar text is exact and names the real person', () => {
    expect(amberBarText(session({ actor: ben }))).toBe(
      'Acting as Ben (Simulated). Actions are recorded as Ben, by Dana. Sending to Jira is off.',
    );
  });

  it('INV-29 no amber bar while acting as the real person', () => {
    expect(amberBarText(session())).toBeNull();
  });

  it('INV-29 the bar shows on every screen while acting even if the switch flag later drops', () => {
    expect(amberBarText(session({ actor: ben, personaSwitchAvailable: false }))).not.toBeNull();
  });

  it('INV-29 switcher and demo tab follow personaSwitchAvailable; setup follows demoSetupAvailable', () => {
    expect(switcherVisible(session())).toBe(true);
    expect(switcherVisible(session({ personaSwitchAvailable: false }))).toBe(false);
    expect(demoTabVisible(session())).toBe(true);
    expect(demoTabVisible(session({ personaSwitchAvailable: false }))).toBe(false);
    expect(
      demoTabVisible(session({ personaSwitchAvailable: false, demoSetupAvailable: true })),
    ).toBe(true);
  });

  it('INV-29 the demo badge follows workspace.demoMode for everyone', () => {
    expect(demoBadgeVisible(session({ isAdmin: false, personaSwitchAvailable: false }))).toBe(true);
    expect(demoBadgeVisible(session({ workspace: { ...workspace, demoMode: false } }))).toBe(false);
  });
});
