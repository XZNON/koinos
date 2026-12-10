import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DemoSeed } from '@koinos/contracts';
import { parse } from 'yaml';

/** `config/demo` of the repository (and of the image): `src/` and `dist/` sit at the same depth. */
export const DEFAULT_DEMO_DIR = fileURLToPath(new URL('../../../../config/demo', import.meta.url));

/** Reads and validates `<dir>/<name>.yaml`. Fails loudly on an invalid file. */
export function loadDemoSeed(dir: string = DEFAULT_DEMO_DIR, name = 'checkout'): DemoSeed {
  const file = `${name}.yaml`;
  const parsed = DemoSeed.safeParse(parse(readFileSync(path.join(dir, file), 'utf8')));
  if (!parsed.success) {
    throw new Error(`Invalid demo seed ${file}: ${parsed.error.issues[0]?.message ?? ''}`);
  }
  return parsed.data;
}
