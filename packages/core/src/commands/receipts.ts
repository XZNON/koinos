import type { Db, Tx } from '@koinos/db';
import { withTx } from '@koinos/db';
import { sql } from 'kysely';
import { KoinosError } from '../errors.js';
import { fingerprint } from './canonical-json.js';

export interface CommandResult<T> {
  status: number;
  body: T;
}

export interface CommandInput<T> {
  /** The acting principal; the receipt key is `(principalId, commandKey)`. */
  principalId: string;
  commandKey: string;
  routeId: string;
  /**
   * Authorization, run before the receipt lookup (06 pipeline: check, then receipt). A replay by an
   * actor who lost access fails here, and a non-member never learns of a receipt.
   */
  authorize: (db: Db) => Promise<void>;
  params?: Record<string, unknown>;
  /** The request body; `commandKey` is excluded from the fingerprint. */
  body?: Record<string, unknown>;
  /**
   * Removes one-time secrets (such as an invitation link) from the body before it is stored.
   * A replay returns the stripped body, never the secret.
   */
  stripForReceipt?: (body: T) => T;
}

export interface CommandOutcome<T> extends CommandResult<T> {
  /** True when the stored result was returned and `run` did not execute. */
  replayed: boolean;
}

/**
 * Runs a mutating command exactly once per `(principal, commandKey)` (INV-24). Inside one
 * transaction it takes an advisory lock on the key, so concurrent duplicates serialize, then looks
 * for a receipt: the same fingerprint returns the stored status and body without running `run`;
 * another fingerprint is `idempotency_mismatch`. Otherwise `run` executes and the receipt commits
 * with its effects. A failed command rolls back and stores nothing.
 */
export async function runCommand<T>(
  db: Db,
  input: CommandInput<T>,
  run: (tx: Tx) => Promise<CommandResult<T>>,
): Promise<CommandOutcome<T>> {
  await input.authorize(db);
  const print = fingerprint({
    routeId: input.routeId,
    ...(input.params ? { params: input.params } : {}),
    ...(input.body ? { body: input.body } : {}),
  });
  return withTx(db, async (tx) => {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${input.principalId}:${input.commandKey}`}, 0))`.execute(
      tx,
    );
    const existing = await tx
      .selectFrom('command_receipt')
      .select(['fingerprint', 'result'])
      .where('principal_id', '=', input.principalId)
      .where('command_key', '=', input.commandKey)
      .executeTakeFirst();
    if (existing) {
      if (!Buffer.from(existing.fingerprint).equals(print)) {
        throw new KoinosError(
          'idempotency_mismatch',
          'This commandKey was already used for a different request',
        );
      }
      const stored = existing.result as unknown as CommandResult<T>;
      return { status: stored.status, body: stored.body, replayed: true };
    }
    const result = await run(tx);
    const stored: CommandResult<T> = {
      status: result.status,
      body: input.stripForReceipt ? input.stripForReceipt(result.body) : result.body,
    };
    await tx
      .insertInto('command_receipt')
      .values({
        principal_id: input.principalId,
        command_key: input.commandKey,
        fingerprint: print,
        result: JSON.stringify(stored),
      })
      .execute();
    return { ...result, replayed: false };
  });
}
