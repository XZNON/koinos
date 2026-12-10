/** A one-line JSON log of the worker; fields never hold message text, tokens or paths of secrets (12 §6). */
export function startupLog(line: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ msg: line, ...fields }));
}
