/**
 * A "New task" or "New draft" form stays mounted while its panel is open, so nothing typed is lost
 * when control moves or a 409 refetch hides it (10 section 4.5). `kept` means hidden, not discarded.
 */
export type FormState = 'closed' | 'open' | 'kept';

export function formState(opened: boolean, allowed: boolean): FormState {
  if (!opened) return 'closed';
  return allowed ? 'open' : 'kept';
}
