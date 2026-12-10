import { createDb } from '@koinos/db';
import { setTodayCeiling, usdToMicrousd } from '@koinos/gateway';
import { z } from 'zod';
import { requireEnv, requireOption, type CliCommand } from './util.js';

const Scope = z.union([z.literal('global'), z.string().regex(/^ws:[0-9a-f-]{36}$/)]);

/**
 * `koinos spend set --scope <global|ws:<id>> --usd <n>`: sets today's ceiling only (12 section 4).
 * A value below what is already reserved plus spent is refused; later days take the environment
 * value. Prints the scope and the new ceiling in micro-USD.
 */
export const spendSetCommand: CliCommand = async ({ values }, io) => {
  const scope = Scope.safeParse(requireOption(values, 'scope'));
  if (!scope.success) throw new Error('--scope must be global or ws:<workspace id>');
  let microusd: number;
  try {
    microusd = usdToMicrousd(requireOption(values, 'usd'));
  } catch {
    throw new Error('--usd must be an amount with at most 6 decimals');
  }
  const handle = createDb(requireEnv(io, 'DATABASE_URL'), { max: 1 });
  try {
    await setTodayCeiling(handle.db, scope.data, microusd, new Date());
    io.stdout(`${scope.data} ceiling today: ${microusd} micro-USD`);
  } finally {
    await handle.destroy();
  }
};
