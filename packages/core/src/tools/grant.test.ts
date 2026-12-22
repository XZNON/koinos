import { describe, expect, it } from 'vitest';
import { attemptRunGrant, replyRunGrant } from './grant.js';

const ALL = [
  'get',
  'reply',
  'save_draft',
  'propose_decision',
  'delegate',
  'ask',
  'request_input',
  'checkpoint',
  'report',
  'propose_send',
  'direct_task',
  'propose_space',
];
const base = { definitionGrant: ALL, readOnly: false, home: false, roomMaster: true };

describe('replyRunGrant', () => {
  it('INV-06 a Home run grant is ⊆ {get, reply, save_draft, propose_decision}: no delegate, ask, propose_send or direct_task', () => {
    const grant = replyRunGrant({ ...base, home: true });
    expect(grant.sort()).toEqual(['get', 'propose_decision', 'reply', 'save_draft']);
    for (const t of ['delegate', 'ask', 'propose_send', 'direct_task']) {
      expect(grant).not.toContain(t);
    }
  });

  it('INV-06 INV-10 propose_space is never in a Home run or a read-only run, and a definition without it never gets it', () => {
    expect(replyRunGrant({ ...base, home: true })).not.toContain('propose_space');
    expect(replyRunGrant({ ...base, readOnly: true })).not.toContain('propose_space');
    expect(
      replyRunGrant({ ...base, definitionGrant: ALL.filter((t) => t !== 'propose_space') }),
    ).not.toContain('propose_space');
    expect(replyRunGrant(base)).toContain('propose_space');
  });

  it('read-only → exactly {get, reply}', () => {
    expect(replyRunGrant({ ...base, readOnly: true }).sort()).toEqual(['get', 'reply']);
  });

  it('a chat reply run gets no checkpoint, report or request_input', () => {
    const grant = replyRunGrant(base);
    for (const t of ['checkpoint', 'report', 'request_input']) expect(grant).not.toContain(t);
  });

  it('INV-07 direct_task only for the room’s master', () => {
    expect(replyRunGrant(base)).toContain('direct_task');
    expect(replyRunGrant({ ...base, roomMaster: false })).not.toContain('direct_task');
  });

  it('INV-07 the result is always ⊆ the definition grant', () => {
    const grant = replyRunGrant({ ...base, definitionGrant: ['get', 'reply'] });
    expect(grant.sort()).toEqual(['get', 'reply']);
    expect(replyRunGrant({ ...base, definitionGrant: [] })).toEqual([]);
  });
});

describe('INV-07 attemptRunGrant', () => {
  const def = ['get', 'reply', 'report', 'checkpoint', 'request_input', 'delegate', 'direct_task'];
  it('is a subset of the task grant when set, and of the definition grant always', () => {
    // Attempt-only tools are structural, not authority: they stay whatever the task grant lists.
    expect(attemptRunGrant(def, ['get', 'propose_send'], true).sort()).toEqual([
      'checkpoint',
      'get',
      'report',
      'request_input',
    ]);
    expect(attemptRunGrant(['get'], ['get', 'delegate'], false)).toEqual(['get']);
  });
  it('a null task grant is the definition grant; direct_task only for the room master', () => {
    expect(attemptRunGrant(def, null, false)).not.toContain('direct_task');
    expect(attemptRunGrant(def, null, true)).toContain('direct_task');
  });
});

describe('ask attempts and replies (S10b)', () => {
  const master = [
    'get',
    'reply',
    'report',
    'checkpoint',
    'save_draft',
    'delegate',
    'ask',
    'propose_send',
    'direct_task',
  ];
  it('an ask attempt with task grant [get] gets {get, report, checkpoint} from the master definition', () => {
    expect(attemptRunGrant(master, ['get'], true).sort()).toEqual(['checkpoint', 'get', 'report']);
  });
  it('a reply run never gets report or checkpoint', () => {
    const grant = replyRunGrant({
      definitionGrant: master,
      readOnly: false,
      home: false,
      roomMaster: true,
    });
    expect(grant).not.toContain('report');
    expect(grant).not.toContain('checkpoint');
    expect(grant).toContain('ask');
  });
});
