import type { PrincipalRef, SessionDto } from '@koinos/contracts';

export interface SwitcherOption {
  /** `null` is the real person (acting as themselves). */
  id: string | null;
  label: string;
  selected: boolean;
}

/** True while the server says the request acts as someone other than the signed-in person. */
export function isActingAsPersona(session: SessionDto): boolean {
  return session.actor.id !== session.realPrincipal.id;
}

/** Header switcher options (10 §7). Everything comes from the session and persona list. */
export function switcherOptions(session: SessionDto, personas: PrincipalRef[]): SwitcherOption[] {
  const acting = isActingAsPersona(session);
  return [
    {
      id: null,
      label: `You (${session.realPrincipal.displayName}, as Asha)`,
      selected: !acting,
    },
    ...personas.map((p) => ({
      id: p.id,
      label: `${p.displayName} · Simulated`,
      selected: acting && session.actor.id === p.id,
    })),
  ];
}

/** The amber bar (10 §7); null when acting as the real person. */
export function amberBarText(session: SessionDto): string | null {
  if (!isActingAsPersona(session)) return null;
  const persona = session.actor.displayName;
  return `Acting as ${persona} (Simulated). Actions are recorded as ${persona}, by ${session.realPrincipal.displayName}. Sending to Jira is off.`;
}

export const switcherVisible = (session: SessionDto): boolean => session.personaSwitchAvailable;

export const demoTabVisible = (session: SessionDto): boolean =>
  session.personaSwitchAvailable || session.demoSetupAvailable;

/** The badge follows the workspace, so simulated history stays labelled for everyone (ruling 12). */
export const demoBadgeVisible = (session: SessionDto): boolean => session.workspace.demoMode;
