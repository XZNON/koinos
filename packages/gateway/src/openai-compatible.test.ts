import { describe, expect, it } from 'vitest';
import { prepareBody } from './openai-compatible.js';

describe('prepareBody', () => {
  const route = { drop_params: ['temperature'], model: 'provider-model' };

  it('drops temperature, forces include_usage on streams, and rewrites the model', () => {
    const input = { model: 'turns.default', stream: true, temperature: 0.2, messages: [] };
    const out = prepareBody(route, input);
    expect(out).toEqual({
      model: 'provider-model',
      stream: true,
      stream_options: { include_usage: true },
      messages: [],
    });
    expect(input.model).toBe('turns.default');
    expect('temperature' in input).toBe(true);
  });

  it('keeps other stream options and overrides include_usage false', () => {
    const out = prepareBody(route, {
      stream: true,
      stream_options: { include_usage: false, x: 1 },
    });
    expect(out.stream_options).toEqual({ include_usage: true, x: 1 });
  });

  it('merges the route request_extra (upstream pinning) into the body', () => {
    const out = prepareBody(
      { ...route, request_extra: { provider: { order: ['Up'], allow_fallbacks: false } } },
      { messages: [] },
    );
    expect(out.provider).toEqual({ order: ['Up'], allow_fallbacks: false });
  });

  it('INV-28 caller-supplied models, provider, route and transforms never reach upstream', () => {
    const body = {
      messages: [],
      model: 'x',
      models: ['other/model'],
      provider: { order: ['Evil'] },
      route: 'fallback',
      transforms: ['middle-out'],
    };
    const pinned = prepareBody(
      { ...route, request_extra: { provider: { order: ['Up'], allow_fallbacks: false } } },
      body,
    );
    expect(pinned).toEqual({
      messages: [],
      model: 'provider-model',
      provider: { order: ['Up'], allow_fallbacks: false },
    });
    expect(prepareBody(route, body)).toEqual({ messages: [], model: 'provider-model' });
  });
});
