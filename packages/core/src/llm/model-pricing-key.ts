import type { LlmConnection, LlmDeployment } from '@trinity-harness/contracts';

/** Repair the old unpriced default only for exact direct-provider model routes. */
export function resolveModelPricingKey(
  connection: Pick<LlmConnection, 'adapter' | 'endpoint'>,
  deployment: Pick<LlmDeployment, 'modelId' | 'pricingKey'>,
): string {
  if (deployment.pricingKey !== 'unpriced' || connection.adapter !== 'anthropic')
    return deployment.pricingKey;
  if (!URL.canParse(connection.endpoint)) return deployment.pricingKey;
  const url = new URL(connection.endpoint);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname.replace(/\/$/, '') !== '/anthropic/v1'
  )
    return deployment.pricingKey;
  if (url.hostname === 'api.minimax.cn') {
    if (deployment.modelId === 'MiniMax-M3') return 'anthropic-cn/MiniMax-M3';
    if (deployment.modelId === 'MiniMax-M3.1-Flash') return 'anthropic/MiniMax-M3.1-Flash';
  }
  if (url.hostname === 'api.minimax.io') {
    if (deployment.modelId === 'MiniMax-M3') return 'anthropic/MiniMax-M3';
    if (deployment.modelId === 'MiniMax-M3.1-Flash') return 'anthropic-global/MiniMax-M3.1-Flash';
  }
  return deployment.pricingKey;
}
