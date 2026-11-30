import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { browserUrlSchema, WebResearchProviderError } from '@trinity-harness/contracts';
import { isPublicProviderAddress } from '../llm/endpoint-policy.js';

/** Syntactic public-target fence shared by both generic web_fetch routes. */
export function isPublicWebResearchUrl(value: string): boolean {
  const parsed = browserUrlSchema.safeParse(value);
  if (!parsed.success) return false;
  const url = new URL(parsed.data);
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.intranet') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home') ||
    hostname === 'metadata.google.internal'
  )
    return false;
  const ip = isIP(hostname);
  if (ip) return isPublicProviderAddress(hostname);
  // Single-label names are internal search domains, not public web targets.
  return hostname.includes('.') && !hostname.endsWith('.');
}

export async function assertPublicWebResearchUrl(
  value: string,
  signal?: AbortSignal,
  resolve: typeof lookup = lookup,
): Promise<void> {
  if (!isPublicWebResearchUrl(value))
    throw new WebResearchProviderError(
      'INVALID_ARGUMENTS',
      'web_fetch requires a public credential-free HTTP(S) URL without internal, loopback, link-local or metadata destinations.',
    );
  const url = new URL(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(hostname)) return;
  signal?.throwIfAborted();
  let addresses: { address: string }[];
  try {
    addresses = await resolve(hostname, { all: true, verbatim: true });
  } catch {
    signal?.throwIfAborted();
    throw new WebResearchProviderError(
      'INVALID_ARGUMENTS',
      'The web_fetch target address could not be validated. No provider request was sent.',
    );
  }
  signal?.throwIfAborted();
  if (!addresses.length || addresses.some((item) => !isPublicProviderAddress(item.address)))
    throw new WebResearchProviderError(
      'INVALID_ARGUMENTS',
      'The web_fetch target resolves to a non-public or mixed destination. No provider request was sent.',
    );
}
