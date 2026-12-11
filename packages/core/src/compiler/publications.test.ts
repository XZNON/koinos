import { describe, expect, it } from 'vitest';
import { compile } from './compile.js';
import type { CompileSnapshot, HistoryMessage } from './types.js';

const CHECKOUT = ['p1', 'p2', 'agent'];

const message = (id: string, body: string, readers: string[]): HistoryMessage => ({
  id,
  authorName: 'Asha',
  authorKind: 'user',
  body,
  readers: new Set(readers),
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
  trigger: message('m-trigger', 'What did we decide?', CHECKOUT),
  decisions: [],
  history: [],
  ...over,
});

const pub = (id: string, body: string, covers = true) => ({
  id,
  sourceRoomName: 'Backend',
  body,
  readers: new Set<string>(),
  releaseCoversAudience: covers,
});

describe('compile section 5 (released publications)', () => {
  it('INV-05 a Checkout run excludes the private Backend message and includes its released answer', () => {
    const backend = message('m-backend', 'Backend-only secret', ['p3']);
    const r = compile(
      snapshot({ history: [backend], publications: [pub('pub-1', 'Use cursors')] }),
    );
    expect(r.ok && r.context).toContain('Use cursors');
    expect(r.ok && r.context).not.toContain('Backend-only secret');
    expect(r.ok && r.publicationIds).toEqual(['pub-1']);
  });

  it('a publication without a release record covering the audience is dropped by I-1', () => {
    const r = compile(snapshot({ publications: [pub('pub-x', 'nope', false)] }));
    expect(r.ok && r.publicationIds).toEqual([]);
    expect(r.ok && r.context).not.toContain('nope');
  });

  it('08 §2 section 5 is newest first and drops the oldest under budget', () => {
    const many = Array.from({ length: 6 }, (_, i) =>
      pub(`pub-${i}`, `answer ${i} ${'x'.repeat(400)}`),
    );
    const full = compile(snapshot({ publications: many }));
    expect(full.ok && full.publicationIds).toEqual(many.map((p) => p.id));
    const tight = compile(snapshot({ publications: many, tokenBudget: 600 }));
    const kept = tight.ok ? tight.publicationIds : [];
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(6);
    expect(kept).toEqual(many.slice(0, kept.length).map((p) => p.id));
  });
});
