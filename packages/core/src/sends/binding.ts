import { canonicalJson } from '../commands/canonical-json.js';

/** What an approval binds (INV-12): the exact revision, target and audience. */
export interface SendBinding {
  artifactRevisionId: string;
  target: unknown;
  audience: unknown;
}

/** Exact equality of two bindings; key order never matters, any other difference does. */
export function bindingEquals(a: SendBinding, b: SendBinding): boolean {
  return (
    a.artifactRevisionId === b.artifactRevisionId &&
    canonicalJson(a.target) === canonicalJson(b.target) &&
    canonicalJson(a.audience) === canonicalJson(b.audience)
  );
}
