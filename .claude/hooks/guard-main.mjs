// PreToolUse(Bash) hook: keeps agents off `main` and away from unsafe merges.
// Exit 2 with a one-line reason on stderr blocks the call.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Split a shell command into simple commands, each a list of unquoted tokens. */
export function parseCommands(input) {
  const commands = [];
  let tokens = [];
  let cur = '';
  let has = false;
  let quote = null;
  const pushToken = () => {
    if (has) tokens.push(cur);
    cur = '';
    has = false;
  };
  const pushCommand = () => {
    pushToken();
    if (tokens.length) commands.push(tokens);
    tokens = [];
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else cur += c;
      continue;
    }
    if (quote === '"') {
      if (c === '\\' && i + 1 < input.length) {
        cur += input[++i];
      } else if (c === '"') quote = null;
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (c === '\\' && i + 1 < input.length) {
      cur += input[++i];
      has = true;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      pushToken();
    } else if (c === '\n' || c === ';' || c === '|') {
      pushCommand();
    } else if (c === '&') {
      const prev = input[i - 1];
      const next = input[i + 1];
      if (prev === '>' || prev === '<' || next === '>') {
        cur += c;
        has = true;
      } else pushCommand();
    } else {
      cur += c;
      has = true;
    }
  }
  pushCommand();
  return commands.map((t) => t.filter((x) => !/^\d*(>>?|<)/.test(x)));
}

const stripRef = (r) => r.replace(/^refs\/heads\//, '');

function isMainRef(r) {
  return stripRef(r) === 'main';
}

/** Remove leading `(`/`{`, VAR=x assignments and `env`/`command` wrappers. */
function normalize(tokens) {
  const t = [...tokens];
  if (t.length) t[0] = t[0].replace(/^[({]+/, '');
  while (t.length && (t[0] === '' || /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0]))) t.shift();
  while (t.length && (t[0] === 'command' || t[0] === 'env' || t[0] === 'exec')) {
    t.shift();
    while (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) t.shift();
  }
  return t;
}

/** Pull `git` global options off, returning { sub, args, dir }. */
function parseGit(t, cwd) {
  let i = 1;
  let dir = cwd;
  while (i < t.length && t[i].startsWith('-')) {
    if (t[i] === '-C' && i + 1 < t.length) {
      dir = path.resolve(dir || '.', t[i + 1]);
      i += 2;
    } else if (t[i] === '-c' && i + 1 < t.length) i += 2;
    else i += 1;
  }
  return { sub: t[i], args: t.slice(i + 1), dir };
}

const block = (reason) => ({ block: true, reason });
const ALLOW = { block: false };

function checkPush(args, branchOf) {
  let force = false;
  let lease = false;
  let all = false;
  let del = false;
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      pos.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('--')) {
      if (a === '--force') force = true;
      else if (a.startsWith('--force-with-lease')) lease = true;
      else if (a === '--all' || a === '--mirror') all = true;
      else if (a === '--delete') del = true;
      else if ((a === '--repo' || a === '--push-option' || a === '--receive-pack' || a === '--exec') && i + 1 < args.length) i++;
    } else if (a.startsWith('-') && a.length > 1) {
      const flags = a.slice(1);
      if (flags.includes('f')) force = true;
      if (flags.includes('d')) del = true;
      if (a === '-o' && i + 1 < args.length) i++;
    } else pos.push(a);
  }
  if (all) return block('git push --all/--mirror is not allowed');
  const refspecs = pos.slice(1);
  let plusForce = false;
  for (const spec of refspecs) {
    let s = spec;
    if (s.startsWith('+')) {
      plusForce = true;
      s = s.slice(1);
    }
    let dest = s.includes(':') ? s.slice(s.lastIndexOf(':') + 1) : s;
    if (dest === 'HEAD' || dest === '@') {
      const b = branchOf();
      if (b === null) return block('cannot tell the current branch; refusing HEAD push');
      dest = b;
    }
    if (isMainRef(dest)) return block('pushing to main is not allowed');
    if (del && isMainRef(s)) return block('deleting main is not allowed');
  }
  if (force || plusForce) return block('force push is not allowed');
  void lease;
  if (refspecs.length === 0) {
    const b = branchOf();
    if (b === null) return block('cannot tell the current branch; refusing bare push');
    if (b === 'main') return block('pushing from main is not allowed');
  }
  return ALLOW;
}

/** Branch after checkout/switch: string, null (unknown), or undefined (unchanged). */
function parseCheckout(args) {
  const flagIdx = args.findIndex((a) =>
    /^(-b|-B|-c|-C|--create|--force-create|--orphan)$/.test(a),
  );
  if (flagIdx >= 0) return args[flagIdx + 1] ?? null;
  const dd = args.indexOf('--');
  const before = dd >= 0 ? args.slice(0, dd) : args;
  if (before.some((a) => a === '--detach' || a === '-d' || a === '-')) return null;
  const pos = before.filter((a) => !a.startsWith('-'));
  if (pos.length === 0) return undefined;
  if (/^@|^HEAD|[~^]/.test(pos[0])) return null;
  return pos[0];
}

function checkOne(rawTokens, ctx) {
  const t = normalize(rawTokens);
  if (!t.length) return ALLOW;
  const cmd = path.basename(t[0]);

  if ((cmd === 'bash' || cmd === 'sh' || cmd === 'zsh') && t.includes('-c')) {
    const inner = t[t.indexOf('-c') + 1];
    if (inner) return checkCommand(inner, ctx);
    return ALLOW;
  }

  if (cmd === 'git') {
    const { sub, args, dir } = parseGit(t, ctx.cwd);
    const branchOf = () => (ctx.override ? ctx.override.value : ctx.getBranch(dir));
    if (sub === 'checkout' || sub === 'switch') {
      const nb = parseCheckout(args);
      if (nb !== undefined) ctx.override = { value: nb };
      return ALLOW;
    }
    if (sub === 'push') return checkPush(args, branchOf);
    if (sub === 'commit') {
      const b = branchOf();
      if (b === null) return block('cannot tell the current branch; refusing commit');
      if (b === 'main') return block('committing on main is not allowed');
      return ALLOW;
    }
    if (sub === 'branch') {
      const del = args.some((a) => a === '--delete' || /^-[a-zA-Z]*[dD][a-zA-Z]*$/.test(a));
      const names = args.filter((a) => !a.startsWith('-'));
      if (del && names.some(isMainRef)) return block('deleting main is not allowed');
    }
    return ALLOW;
  }

  if (cmd === 'gh') {
    const rest = t.slice(1).filter((a) => a !== '');
    if (rest[0] === 'pr' && rest[1] === 'merge') {
      if (ctx.agentType) return block('only the orchestrator merges PRs');
      if (rest.includes('--admin')) return block('gh pr merge --admin is not allowed');
      if (!rest.includes('--squash') && !rest.includes('-s')) {
        return block('gh pr merge requires --squash');
      }
      return ALLOW;
    }
    if (rest[0] === 'api') {
      const args = rest.slice(1);
      let del = false;
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === '-X' || a === '--method') && /^delete$/i.test(args[i + 1] ?? '')) del = true;
        else if (/^(-X|--method=?)delete$/i.test(a)) del = true;
      }
      if (del && args.some((a) => /heads\/main(\/|\?|$)/.test(a))) {
        return block('deleting the main ref is not allowed');
      }
    }
  }
  return ALLOW;
}

function checkCommand(command, ctx) {
  for (const toks of parseCommands(command)) {
    const r = checkOne(toks, ctx);
    if (r.block) return r;
  }
  return ALLOW;
}

export function defaultGetBranch(dir) {
  try {
    const r = spawnSync('git', ['-C', dir || '.', 'rev-parse', '--abbrev-ref', 'HEAD'], {
      encoding: 'utf8',
    });
    if (r.status !== 0) return null;
    const b = r.stdout.trim();
    return b && b !== 'HEAD' ? b : null;
  } catch {
    return null;
  }
}

/**
 * @param {{command?: string, cwd?: string, agentType?: string}} input
 * @param {{getBranch?: (dir: string) => string | null}} [deps]
 * @returns {{block: boolean, reason?: string}}
 */
export function decide(input, deps = {}) {
  const ctx = {
    cwd: input.cwd || '.',
    agentType: input.agentType,
    getBranch: deps.getBranch ?? defaultGetBranch,
    override: null,
  };
  return checkCommand(input.command ?? '', ctx);
}

async function main() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  const result = decide({
    command: data?.tool_input?.command,
    cwd: data?.cwd,
    agentType: data?.agent_type,
  });
  if (result.block) {
    process.stderr.write(`Blocked: ${result.reason}\n`);
    process.exit(2);
  }
  process.exit(0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
