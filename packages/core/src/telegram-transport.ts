import { ProxyAgent } from 'undici';

/** Keep the optional proxy scoped to Telegram Bot API requests. */
export function createTelegramFetch(proxyUrl: string | undefined): typeof fetch {
  if (!proxyUrl) return fetch;
  let proxy: URL;
  try {
    proxy = new URL(proxyUrl);
    if (
      !['http:', 'https:'].includes(proxy.protocol) ||
      proxy.pathname !== '/' ||
      proxy.search ||
      proxy.hash
    ) {
      throw new Error();
    }
  } catch {
    throw new Error('TELEGRAM_HTTPS_PROXY must be an HTTP or HTTPS proxy origin');
  }
  const dispatcher = new ProxyAgent(proxy.href);
  return (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== 'https://api.telegram.org' || url.username || url.password) {
      throw new Error('Invalid Telegram Bot API destination');
    }
    const options = { ...init, redirect: 'error' as const, dispatcher };
    // Node supports this dispatcher at runtime. Its bundled declarations can track a different Undici major.
    return fetch(input, options as RequestInit);
  };
}
