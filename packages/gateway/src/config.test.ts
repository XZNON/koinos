import { describe, expect, it } from 'vitest';
import { parseModelsConfig, routesInUse } from './config.js';

const yaml = (provider = 'p1', keyVar = 'P1_KEY') => `
providers:
  p1: { kind: openai_compatible, base_url_env: P1_URL, base_url_default: 'https://example.test/v1/', api_key_env: ${keyVar} }
routes:
  turns.default:
    kind: chat
    provider: ${provider}
    model: m-1
    price_usd_per_mtok: { input: 1, output: 2 }
`;

describe('models config', () => {
  it('resolves a provider from its environment and trims the base URL', () => {
    const config = parseModelsConfig(yaml(), { P1_KEY: 'secret-value' });
    expect(config.providers.get('p1')).toEqual({
      baseUrl: 'https://example.test/v1',
      apiKey: 'secret-value',
    });
  });

  it('an unknown provider reference fails', () => {
    expect(() => parseModelsConfig(yaml('nope'), { P1_KEY: 'k' })).toThrow(/unknown provider/);
  });

  it('a configured route whose key variable is missing fails, naming the variable and never a value', () => {
    let message = '';
    try {
      parseModelsConfig(yaml(), { OTHER: 'leak-me' });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain('P1_KEY');
    expect(message).not.toContain('leak-me');
  });

  it('price fields are required', () => {
    const noPrice = yaml().replace('price_usd_per_mtok: { input: 1, output: 2 }', '');
    expect(() => parseModelsConfig(noPrice, { P1_KEY: 'k' })).toThrow(/price_usd_per_mtok/);
  });

  it('a flat per-call price is accepted instead of a per-token price', () => {
    const flat = yaml().replace(
      'price_usd_per_mtok: { input: 1, output: 2 }',
      'price_usd_per_call: 0.002',
    );
    expect(() => parseModelsConfig(flat, { P1_KEY: 'k' })).not.toThrow();
  });

  it('a fallback naming an unknown route fails', () => {
    const bad = yaml() + '    fallback: nope\n';
    expect(() => parseModelsConfig(bad, { P1_KEY: 'k' })).toThrow(/unknown fallback/);
  });

  it('keys are validated only for the providers of routes in use', () => {
    const two = `
providers:
  p1: { kind: openai_compatible, base_url_env: P1_URL, base_url_default: 'https://a.test/v1', api_key_env: P1_KEY }
  p2: { kind: openai_compatible, base_url_env: P2_URL, base_url_default: 'https://b.test/v1', api_key_env: P2_KEY }
routes:
  turns.default: { kind: chat, provider: p1, model: m1, price_usd_per_mtok: { input: 1, output: 2 } }
  turns.other: { kind: chat, provider: p2, model: m2, price_usd_per_mtok: { input: 1, output: 2 } }
`;
    const env = { P1_KEY: 'k' };
    expect(() => parseModelsConfig(two, env)).toThrow(/P2_KEY/);
    const config = parseModelsConfig(two, env, { inUse: (f) => routesInUse(f, []) });
    expect([...config.providers.keys()]).toEqual(['p1']);
    expect(() =>
      parseModelsConfig(two, env, { inUse: (f) => routesInUse(f, ['turns.other']) }),
    ).toThrow(/P2_KEY/);
  });

  const so = (extra = '', timeout = 'timeout_ms: 500', fb = 'fallback: judgments.fallback') => `
providers:
  p1: { kind: openai_compatible, base_url_env: P1_URL, base_url_default: 'https://a.test/v1', api_key_env: P1_KEY }
routes:
  turns.default: { kind: chat, provider: p1, model: m1, price_usd_per_mtok: { input: 1, output: 2 } }
  judgments.default: { kind: systemone, provider: p1, model: m2, ${timeout ? timeout + ', ' : ''}${fb}, max_output_tokens: 512, price_usd_per_mtok: { input: 1, output: 0 }${extra} }
  judgments.fallback: { kind: systemone, provider: p1, model: m3, timeout_ms: 500, price_usd_per_mtok: { input: 1, output: 2 } }
`;

  it('a systemone route without timeout_ms fails', () => {
    expect(() => parseModelsConfig(so('', ''), { P1_KEY: 'k' })).toThrow(/timeout_ms/);
  });

  it('a systemone fallback naming a chat route fails', () => {
    expect(() =>
      parseModelsConfig(so('', 'timeout_ms: 500', 'fallback: turns.default'), { P1_KEY: 'k' }),
    ).toThrow(/not a systemone route/);
  });

  it('an unknown systemone_adapter fails and a known one is accepted', () => {
    expect(() => parseModelsConfig(so(', systemone_adapter: nope'), { P1_KEY: 'k' })).toThrow(
      /systemone_adapter/,
    );
    const ok = parseModelsConfig(so(', systemone_adapter: subq'), { P1_KEY: 'k' });
    expect(ok.file.routes['judgments.default']?.systemone_adapter).toBe('subq');
  });

  it('the provider of a fallback route is resolved when its key is set, and is simply absent when not', () => {
    const two = so()
      .replace(
        'judgments.fallback: { kind: systemone, provider: p1,',
        'judgments.fallback: { kind: systemone, provider: p2,',
      )
      .replace(
        'routes:',
        "  p2: { kind: openai_compatible, base_url_env: P2_URL, base_url_default: 'https://b.test/v1', api_key_env: P2_KEY }\nroutes:",
      );
    const inUse = (f: Parameters<typeof routesInUse>[0]) => routesInUse(f, []);
    const withKey = parseModelsConfig(two, { P1_KEY: 'k', P2_KEY: 'k2' }, { inUse });
    expect(withKey.providers.get('p2')?.baseUrl).toBe('https://b.test/v1');
    // A fallback without a key is not configured: boot still succeeds and no call goes to it.
    const without = parseModelsConfig(two, { P1_KEY: 'k' }, { inUse });
    expect(without.providers.has('p2')).toBe(false);
  });

  it('routesInUse lists judgments.default and not judgments.fallback', () => {
    const { file } = parseModelsConfig(so(), { P1_KEY: 'k' });
    const used = routesInUse(file, []);
    expect(used).toContain('judgments.default');
    expect(used).not.toContain('judgments.fallback');
  });
});
