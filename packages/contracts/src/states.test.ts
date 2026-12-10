import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as S from './states.js';

const sql = readFileSync(
  fileURLToPath(new URL('../../db/migrations/0001_schema.sql', import.meta.url)),
  'utf8',
);

/** Text of one `CREATE TABLE <table> (...)` statement, up to the closing `);` at a line end. */
function tableBlock(table: string): string {
  const start = sql.search(new RegExp(`^CREATE TABLE ${table} \\(`, 'm'));
  if (start < 0) throw new Error(`table ${table} not found in 0001_schema.sql`);
  const end = sql.indexOf(');\n', start);
  return sql.slice(start, end + 2);
}

function quoted(list: string): string[] {
  return [...list.matchAll(/'([^']*)'/g)].map((m) => m[1] as string);
}

/** The list of `CHECK (<column> IN ('a','b'))` that follows the column definition. */
function checkIn(table: string, column: string): string[] {
  const block = tableBlock(table);
  const re = new RegExp(`\\b${column} [^;]*?CHECK \\(${column} IN \\(([^)]*)\\)\\)`);
  const m = re.exec(block);
  if (!m) throw new Error(`no CHECK (${column} IN ...) on ${table}`);
  return quoted(m[1] as string);
}

/** The list of `CHECK (<column> <@ ARRAY[...])`. */
function checkArray(table: string, column: string): string[] {
  const m = new RegExp(`CHECK \\(${column} <@ ARRAY\\[([^\\]]*)\\]\\)`).exec(tableBlock(table));
  if (!m) throw new Error(`no CHECK (${column} <@ ARRAY[...]) on ${table}`);
  return quoted(m[1] as string);
}

const sorted = (xs: readonly string[]) => [...xs].sort();

describe('state enums match the CHECK lists of 0001_schema.sql (drift guard)', () => {
  const cases: [string, readonly string[], string, string][] = [
    ['WorkspaceOrigin', S.WorkspaceOrigin.options, 'workspace', 'origin'],
    ['PrincipalKind', S.PrincipalKind.options, 'principal', 'kind'],
    ['PrincipalStatus', S.PrincipalStatus.options, 'principal', 'status'],
    ['InvitationKind', S.InvitationKind.options, 'invitation', 'kind'],
    ['InvitationState', S.InvitationState.options, 'invitation', 'state'],
    ['HouseLevel', S.HouseLevel.options, 'invitation', 'house_level'],
    ['HouseLevel', S.HouseLevel.options, 'house_grant', 'level'],
    ['RoomKind', S.RoomKind.options, 'room', 'kind'],
    ['RoomStatus', S.RoomStatus.options, 'room', 'status'],
    ['RoomAccess', S.RoomAccess.options, 'room_member', 'access'],
    ['AgentKind', S.AgentKind.options, 'agent_definition', 'kind'],
    ['AgentStatus', S.AgentStatus.options, 'agent_definition', 'status'],
    ['ReplyRequestState', S.ReplyRequestState.options, 'reply_request', 'state'],
    ['NotificationState', S.NotificationState.options, 'notification', 'state'],
    ['TaskKind', S.TaskKind.options, 'task', 'kind'],
    ['TaskStatus', S.TaskStatus.options, 'task', 'status'],
    ['TaskWaitingKind', S.TaskWaitingKind.options, 'task', 'waiting_kind'],
    ['TaskOutcome', S.TaskOutcome.options, 'task', 'outcome'],
    ['AttemptExecutorKind', S.AttemptExecutorKind.options, 'attempt', 'executor_kind'],
    ['AttemptState', S.AttemptState.options, 'attempt', 'state'],
    ['AttemptOutcome', S.AttemptOutcome.options, 'attempt', 'outcome'],
    ['RunState', S.RunState.options, 'run', 'state'],
    ['ReleaseScope', S.ReleaseScope.options, 'decision', 'release_scope'],
    ['DecisionRevisionStatus', S.DecisionRevisionStatus.options, 'decision_revision', 'status'],
    ['PublicationState', S.PublicationState.options, 'publication', 'state'],
    ['ActionConnector', S.ActionConnector.options, 'action', 'connector'],
    ['ActionOperation', S.ActionOperation.options, 'action', 'operation'],
    ['ActionState', S.ActionState.options, 'action', 'state'],
    ['HoldKind', S.HoldKind.options, 'hold', 'kind'],
    ['HoldState', S.HoldState.options, 'hold', 'state'],
    ['HoldClearMode', S.HoldClearMode.options, 'hold', 'clear_mode'],
    ['ApprovalState', S.ApprovalState.options, 'approval', 'state'],
    ['ApprovalRetiredReason', S.ApprovalRetiredReason.options, 'approval', 'retired_reason'],
    ['HandoffKind', S.HandoffKind.options, 'handoff', 'kind'],
    ['HandoffState', S.HandoffState.options, 'handoff', 'state'],
    ['JudgmentOp', S.JudgmentOp.options, 'judgment', 'op'],
    ['JudgmentState', S.JudgmentState.options, 'judgment', 'state'],
    ['JobState', S.JobState.options, 'job', 'state'],
  ];

  it.each(cases)('%s equals %s.%s', (_name, options, table, column) => {
    expect(sorted(options)).toEqual(sorted(checkIn(table, column)));
  });

  it('RoomRole equals the room_member.roles CHECK', () => {
    expect(sorted(S.RoomRole.options)).toEqual(sorted(checkArray('room_member', 'roles')));
  });

  it('CompletionRequirement equals the task.completion_requires CHECK', () => {
    expect(sorted(S.CompletionRequirement.options)).toEqual(
      sorted(checkArray('task', 'completion_requires')),
    );
  });

  it('NotificationPriority is the 0..3 range of notification.priority', () => {
    expect(sql).toMatch(/priority smallint NOT NULL CHECK \(priority BETWEEN 0 AND 3\)/);
    expect([...S.NOTIFICATION_PRIORITIES]).toEqual([0, 1, 2, 3]);
  });
});

describe('05 state tables', () => {
  it('lists the run outcome codes of 05 Attempt', () => {
    expect(sorted(S.RunError.options)).toEqual(
      sorted([
        'no_result',
        'nonzero_exit',
        'start_timeout',
        'context_overflow',
        'wall_clock',
        'budget',
        'stream_error',
        'worker_restart',
        'superseded',
        'provider_unavailable',
        'spend_ceiling_reached',
        'installation_revoked',
        'kill_switch',
      ]),
    );
  });
});
