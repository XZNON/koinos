import { z } from 'zod';
import { RoleTemplateKey } from './agents.js';
import { HouseLevel, ReleaseScope, RoomAccess, RoomKind, RoomRole } from './states.js';

const Key = z.string().regex(/^[a-z][a-z0-9-]*$/);

const Grant = z.object({ level: HouseLevel, is_admin: z.boolean().default(false) }).strict();

/** A persona is a name and nothing else: no email, no account, no Atlassian ID (INV-29). */
const Persona = z.object({ key: Key, display_name: z.string().min(1), grant: Grant }).strict();

const Room = z
  .object({
    key: Key,
    name: z.string().min(1),
    kind: RoomKind.exclude(['home', 'workroom']),
    lead: Key.optional(),
    judgments_enabled: z.boolean(),
    master: z.string().min(1),
    /** An agent role of the House (D24, V1-50): created from `template` with this name, team and duty. */
    specialist: z
      .object({
        template: RoleTemplateKey,
        team: z.string().min(1),
        display_name: z.string().min(1),
        duty: z.string().min(1).max(2_000),
      })
      .strict(),
    /** Other rooms this room's specialist is a direct member of (it must read a room to take a task of it). */
    specialist_in: z.array(Key).default([]),
    /** Rooms whose master may ask this room (an ask needs room.ask for the agent as well as the person). */
    ask_from: z.array(Key).default([]),
    members: z.array(
      z
        .object({ who: Key, roles: z.array(RoomRole), access: RoomAccess.default('direct') })
        .strict(),
    ),
  })
  .strict();

const Decision = z
  .object({
    room: Key,
    key: z.string().min(1),
    by: Key,
    /** Who may read approved revisions: the room (default) or every member of the House. */
    release_scope: ReleaseScope.default('room'),
    revisions: z
      .array(
        z
          .object({ value: z.string().min(1), rationale: z.string(), approve: z.boolean() })
          .strict(),
      )
      .min(1),
  })
  .strict();

/** A `config/demo/*.yaml` seed (V1-50): fixture data for `setupDemo`. */
export const DemoSeed = z
  .object({
    key: Key,
    house: z.string().min(1),
    caller: z.object({ key: Key, grant: Grant }).strict(),
    personas: z.array(Persona),
    rooms: z.array(Room).min(1),
    decisions: z.array(Decision),
  })
  .strict()
  .superRefine((seed, ctx) => {
    const personas = new Set(seed.personas.map((p) => p.key));
    const people = new Set([seed.caller.key, ...personas]);
    const rooms = new Set(seed.rooms.map((r) => r.key));
    const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
    for (const r of seed.rooms) {
      if (r.lead && !people.has(r.lead)) bad(`room ${r.key}: unknown lead ${r.lead}`);
      for (const k of [...r.ask_from, ...r.specialist_in])
        if (!rooms.has(k)) bad(`room ${r.key}: unknown room ${k}`);
      for (const m of r.members) if (!people.has(m.who)) bad(`room ${r.key}: unknown ${m.who}`);
    }
    for (const d of seed.decisions) {
      if (!rooms.has(d.room)) bad(`decision ${d.key}: unknown room ${d.room}`);
      if (!personas.has(d.by)) bad(`decision ${d.key}: by must be a persona`);
    }
  });
export type DemoSeed = z.infer<typeof DemoSeed>;
