import type { ErrorCode } from '@koinos/contracts';
import { isKoinosError } from '@koinos/core';
import { ZodError } from 'zod';

export interface ToolErrorResult {
  [key: string]: unknown;
  isError: true;
  content: { type: 'text'; text: string }[];
  structuredContent: { error: { code: ErrorCode; message: string } };
}

/**
 * A failed tool call (07): `isError` plus `structuredContent.error`. The message never reveals an
 * inaccessible resource (INV-04); unexpected errors say nothing about their cause.
 */
export function toolError(err: unknown, message?: string): ToolErrorResult {
  let code: ErrorCode = 'internal';
  let text = 'Something went wrong';
  if (typeof err === 'string') {
    code = err as ErrorCode;
    text = message ?? err;
  } else if (isKoinosError(err)) {
    code = err.code;
    text = err.message;
  } else if (err instanceof ZodError) {
    code = 'validation_failed';
    text = `Invalid input: ${err.issues.map((i) => `${i.path.join('.') || 'input'} ${i.message}`).join('; ')}`;
  }
  return {
    isError: true,
    content: [{ type: 'text', text }],
    structuredContent: { error: { code, message: text } },
  };
}
