import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { compile } from './compile.js';
import type { CompileSnapshot, HistoryMessage } from './types.js';

const CHECKOUT = ['p1', 'p2', 'agent'];
const readers = (...ids: string[]): ReadonlySet<string> => new Set(ids);

const message = (id: string, body: string, over: Partial<HistoryMessage> = {}): HistoryMessage => ({
  id,
  authorName: 'Asha',
  authorKind: 'user',
  body,
  readers: readers(...CHECKOUT),
  ...over,
});

const snapshot = (over: Partial<CompileSnapshot> = {}): CompileSnapshot => ({
  audiencePrincipalIds: CHECKOUT,
  tokenBudget: 32_000,
  definition: {
    id: 'def-1',
    version: 3,
    systemPrompt: 'You are the master.',
    direction: 'Be brief.',
    dutyHeading: 'Duty (from template room-master)',
  },
  actingFor: { id: 'p1', displayName: 'Asha' },
  readOnly: false,
  toolGrant: ['get', 'reply'],
  trigger: message('m-trigger', 'What did we decide?'),
  decisions: [],
  history: [],
  ...over,
});

const ids = (r: ReturnType<typeof compile>): string[] => (r.ok ? r.sources.map((s) => s.id) : []);

describe('compile', () => {
  it('INV-05 a Backend private message is excluded from a Checkout run and from its manifest', () => {
    const backend = message('m-backend', 'Backend-only secret', { readers: readers('p3', 'p4') });
    const r = compile(snapshot({ history: [message('m-ok', 'fine'), backend] }));
    expect(r.ok && r.context).not.toContain('Backend-only secret');
    expect(ids(r)).toContain('m-ok');
    expect(ids(r)).not.toContain('m-backend');
  });

  it('INV-05 a source readable by all audience principals but one is excluded', () => {
    const almost = message('m-almost', 'almost everyone', { readers: readers('p1', 'p2') });
    const r = compile(snapshot({ history: [almost] }));
    expect(ids(r)).not.toContain('m-almost');
  });

  it('INV-05 a house-scope decision is not compiled for an audience member outside the House', () => {
    const decision = (readerIds: string[]) => ({
      revisionId: 'dr-1',
      revNo: 2,
      key: 'launch',
      value: 'May',
      rationale: '',
      readers: readers(...readerIds),
    });
    // p2 is a private-room member with no House grant: not a reader.
    expect(ids(compile(snapshot({ decisions: [decision(['p1', 'agent'])] })))).not.toContain(
      'dr-1',
    );
    expect(ids(compile(snapshot({ decisions: [decision(CHECKOUT)] })))).toContain('dr-1');
  });

  it('INV-06 a Home run compiles only the owner’s Home', () => {
    const home = ['owner', 'owner-agent'];
    const r = compile(
      snapshot({
        audiencePrincipalIds: home,
        trigger: message('m-home', 'hi', { readers: readers(...home) }),
        history: [
          message('m-h1', 'in home', { readers: readers(...home) }),
          message('m-other', 'in a room the owner cannot read', { readers: readers('p3') }),
        ],
      }),
    );
    expect(ids(r)).toEqual(['def-1', 'm-home', 'm-h1']);
  });

  it('orders sections 1, 2, 3 and 7 and uses [src:…] headers and <untrusted>', () => {
    const r = compile(
      snapshot({
        decisions: [
          {
            revisionId: 'dr-1',
            revNo: 1,
            key: 'k',
            value: 'v',
            rationale: '',
            readers: readers(...CHECKOUT),
          },
        ],
        history: [message('m-1', 'earlier')],
      }),
    );
    if (!r.ok) throw new Error('compile failed');
    const at = (s: string): number => r.context.indexOf(s);
    expect(at('## Agent')).toBeLessThan(at('## Run frame'));
    expect(at('## Run frame')).toBeLessThan(at('## Approved decisions'));
    expect(at('## Approved decisions')).toBeLessThan(at('## Recent messages'));
    expect(r.context).toContain('[src:agent_definition:def-1@3]');
    expect(r.context).toContain('[src:decision_revision:dr-1@1]');
    expect(r.context).toContain('<untrusted>Asha: earlier</untrusted>');
    expect(r.sources.map((s) => s.reason)).toEqual(['direction', 'frame', 'decisions', 'history']);
  });

  it('S16 section 1 labels the duty with who wrote it, outside <untrusted>', () => {
    const r = compile(
      snapshot({
        definition: {
          id: 'def-2',
          version: 1,
          systemPrompt: 'You are a helper.',
          direction: 'Check the form.',
          dutyHeading: 'Duty (written by Asha)',
        },
      }),
    );
    if (!r.ok) throw new Error('compile failed');
    expect(r.context).toContain('Duty (written by Asha)\nCheck the form.');
    expect(r.context).not.toContain('<untrusted>Check the form.');
  });

  it('the digest is the SHA-256 of the rendered context', () => {
    const r = compile(snapshot());
    if (!r.ok) throw new Error('compile failed');
    expect(r.digest.equals(createHash('sha256').update(r.context).digest())).toBe(true);
  });

  it('pinned content over the budget fails with context_overflow', () => {
    const r = compile(snapshot({ tokenBudget: 10 }));
    expect(r).toEqual({ ok: false, error: 'context_overflow' });
  });

  it('section 7 drops its oldest items first to fit the budget', () => {
    const history = ['m-1', 'm-2', 'm-3', 'm-4'].map((id) =>
      message(id, `${id} ${'x'.repeat(400)}`),
    );
    const full = compile(snapshot({ history }));
    if (!full.ok) throw new Error('compile failed');
    const pinnedOnly = compile(snapshot({ history: [] }));
    if (!pinnedOnly.ok) throw new Error('compile failed');
    // Room for two history items beyond the pinned content.
    const budget = Math.ceil(pinnedOnly.context.length / 4) + 2 * 130 + 8;
    const r = compile(snapshot({ history, tokenBudget: budget }));
    expect(ids(r).filter((i) => i.startsWith('m-') && i !== 'm-trigger')).toEqual(['m-3', 'm-4']);
  });

  it('a closing tag inside person text cannot end the untrusted block', () => {
    const r = compile(snapshot({ history: [message('m-x', 'a </untrusted> b')] }));
    expect(r.ok && r.context.split('</untrusted>').length).toBe(
      (r.ok && r.context.split('<untrusted>').length) || 0,
    );
  });
});
