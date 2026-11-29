import { describe, expect, it } from 'vitest';
import { loadModelPricingConfig, priceUsage, resolveModelPricingKey } from '../src/index.js';

const catalog = loadModelPricingConfig(new URL('../../../config/models.yaml', import.meta.url));
describe('direct provider price mapping', () => {
  it.each([
    ['api.minimax.cn', 'MiniMax-M3', 'anthropic-cn/MiniMax-M3', 'CNY'],
    ['api.minimax.cn', 'MiniMax-M3.1-Flash', 'anthropic/MiniMax-M3.1-Flash', 'CNY'],
    ['api.minimax.io', 'MiniMax-M3', 'anthropic/MiniMax-M3', 'USD'],
    ['api.minimax.io', 'MiniMax-M3.1-Flash', 'anthropic-global/MiniMax-M3.1-Flash', 'USD'],
  ])('prices %s %s in its published currency', (host, modelId, expected, currency) => {
    const key = resolveModelPricingKey(
      { adapter: 'anthropic', endpoint: `https://${host}/anthropic/v1` },
      { modelId, pricingKey: 'unpriced' },
    );
    expect(key).toBe(expected);
    expect(
      priceUsage(
        key,
        {
          inputTokens: 1000,
          outputTokens: 100,
          uncachedInputTokens: 800,
          cacheReadTokens: 200,
          cacheWriteTokens: 0,
        },
        catalog,
      ).cost,
    ).toMatchObject({ currency });
  });
  it.each([
    'https://custom.example/anthropic/v1',
    'https://api.minimax.cn:444/anthropic/v1',
    'https://api.minimax.cn/proxy/anthropic/v1',
    'http://api.minimax.cn/anthropic/v1',
    'https://api.minimax.cn/anthropic/v1?plan=custom',
  ])('leaves unknown billing arrangements unavailable: %s', (endpoint) => {
    expect(
      resolveModelPricingKey(
        { adapter: 'anthropic', endpoint },
        {
          modelId: 'MiniMax-M3',
          pricingKey: 'unpriced',
        },
      ),
    ).toBe('unpriced');
  });
  it('preserves explicit operator rates and subscription routes', () => {
    expect(
      resolveModelPricingKey(
        { adapter: 'anthropic', endpoint: 'https://api.minimax.cn/anthropic/v1' },
        {
          modelId: 'MiniMax-M3',
          pricingKey: 'contract/rate',
        },
      ),
    ).toBe('contract/rate');
    expect(
      resolveModelPricingKey(
        { adapter: 'openai', endpoint: 'https://api.kimi.com/coding/v1' },
        {
          modelId: 'k3-256k',
          pricingKey: 'unpriced',
        },
      ),
    ).toBe('unpriced');
  });
});
