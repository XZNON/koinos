import { describe, expect, it } from 'vitest';
import { parseModelsConfig } from './config.js';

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
});
