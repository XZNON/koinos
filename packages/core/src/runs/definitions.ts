import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentDefinitionFile, type AgentKind } from '@koinos/contracts';
import type { Db, Tx } from '@koinos/db';
import { withTx } from '@koinos/db';
import { parse } from 'yaml';
import { canonicalJson } from '../commands/canonical-json.js';
import { KoinosError } from '../errors.js';

/** Fields of a definition that make a new version when they change. */
function canonicalFields(t: AgentDefinitionFile): string {
  return canonicalJson({
    kind: t.kind,
    team: t.team ?? null,
    accepts: t.accepts,
    model_route: t.model_route,
    tool_grant: t.tool_grant,
    system_prompt: t.system_prompt,
    direction: t.direction,
  });
}

/** Reads and validates every `*.yaml` file of `dir` (`config/agents`). Fails loudly on an invalid file. */
export function loadAgentTemplates(dir: string): AgentDefinitionFile[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .sort();
  return files.map((f) => {
    const parsed = AgentDefinitionFile.safeParse(parse(readFileSync(path.join(dir, f), 'utf8')));
    if (!parsed.success) {
      throw new Error(`Invalid agent definition ${f}: ${parsed.error.issues[0]?.message ?? ''}`);
    }
    return parsed.data;
  });
}

/** `config/agents` of the repository (and of the image): `src/` and `dist/` sit at the same depth. */
export const DEFAULT_AGENTS_DIR = fileURLToPath(
  new URL('../../../../config/agents', import.meta.url),
);

let templates: readonly AgentDefinitionFile[] | undefined;

/** The templates new agents are created from. Set at boot, after `syncAgentDefinitions`. */
export function setAgentTemplates(next: readonly AgentDefinitionFile[]): void {
  templates = next;
}

export function templateFor(kind: AgentKind, team?: string): AgentDefinitionFile {
  templates ??= loadAgentTemplates(DEFAULT_AGENTS_DIR);
  const t = templates.find((x) => x.kind === kind && (x.team ?? null) === (team ?? null));
  if (!t) throw new KoinosError('internal', `No agent template of kind ${kind} is loaded`);
  return t;
}

async function insertVersion(
  tx: Tx,
  workspaceId: string,
  principalId: string,
  version: number,
  t: AgentDefinitionFile,
): Promise<string> {
  const row = await tx
    .insertInto('agent_definition')
    .values({
      workspace_id: workspaceId,
      principal_id: principalId,
      version,
      kind: t.kind,
      team: t.team ?? null,
      accepts: t.accepts,
      model_route: t.model_route,
      tool_grant: t.tool_grant,
      system_prompt: t.system_prompt,
      direction: t.direction,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/**
 * Creates an agent principal of `kind` with version 1 of the current template. `actsFor` is the
 * owner of a personal agent. Returns the principal ID and the definition ID.
 */
export async function createAgentFromTemplate(
  tx: Tx,
  input: {
    workspaceId: string;
    kind: AgentKind;
    team?: string;
    displayName?: string;
    actsForPrincipalId?: string;
  },
): Promise<{ principalId: string; definitionId: string }> {
  const t = templateFor(input.kind, input.team);
  const principal = await tx
    .insertInto('principal')
    .values({
      workspace_id: input.workspaceId,
      kind: 'agent',
      display_name: input.displayName ?? t.display_name,
      acts_for_principal_id: input.actsForPrincipalId ?? null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const definitionId = await insertVersion(tx, input.workspaceId, principal.id, 1, t);
  return { principalId: principal.id, definitionId };
}

/**
 * Syncs the templates (matched by kind and team) into `agent_definition`: every agent whose latest version is of a template's
 * kind and differs from it gets version + 1; an unchanged template adds nothing (V1-15). Runs in one
 * transaction at web boot, before the server listens. Returns the number of versions added.
 */
export async function syncAgentDefinitions(
  db: Db,
  files: readonly AgentDefinitionFile[],
): Promise<number> {
  return withTx(db, async (tx) => {
    let added = 0;
    for (const t of files) {
      const rows = await tx
        .selectFrom('agent_definition')
        .selectAll()
        .where('kind', '=', t.kind)
        .where((eb) => (t.team ? eb('team', '=', t.team) : eb('team', 'is', null)))
        .orderBy('version', 'desc')
        .execute();
      const seen = new Set<string>();
      const latest = rows.filter((r) => !seen.has(r.principal_id) && seen.add(r.principal_id));
      const wanted = canonicalFields(t);
      for (const d of latest) {
        const current = canonicalFields({
          key: t.key,
          display_name: t.display_name,
          kind: t.kind,
          ...(d.team ? { team: d.team } : {}),
          accepts: d.accepts,
          model_route: d.model_route,
          tool_grant: d.tool_grant as AgentDefinitionFile['tool_grant'],
          system_prompt: d.system_prompt,
          direction: d.direction,
        });
        if (current === wanted) continue;
        await insertVersion(tx, d.workspace_id, d.principal_id, d.version + 1, t);
        added += 1;
      }
    }
    return added;
  });
}
