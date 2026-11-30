import { createHash } from 'node:crypto';
import {
  BROWSER_LIMITS,
  webResearchObservationSchema,
  webResearchResultSchema,
  type BlobStore,
  type BrowserRange,
  type SessionEvent,
  type WebResearchObservation,
  type WebResearchResult,
} from '@trinity-harness/contracts';
import { canonicalBrowserJson, suppressedBrowserCalls } from './browser-artifacts.js';

export function webResearchHash(
  observation: Omit<WebResearchObservation, 'hash'> | WebResearchObservation,
): string {
  const { hash: _hash, ...payload } = observation as WebResearchObservation;
  void _hash;
  return createHash('sha256').update(canonicalBrowserJson(payload)).digest('hex');
}

export function webResearchArtifactUri(sessionId: string, observationId: string): string {
  return `blob://web-research/${encodeURIComponent(sessionId)}/${observationId}.json`;
}

export function webResearchDeliveries(
  events: readonly SessionEvent[],
  sessionId: string,
  from = 0,
): { result: WebResearchResult; callId: string; seq: number }[] {
  const calls = new Set<string>();
  const suppressed = suppressedBrowserCalls(events);
  const deliveries: { result: WebResearchResult; callId: string; seq: number }[] = [];
  for (let index = from; index < events.length; index++) {
    const event = events[index]!;
    if (event.type === 'tool/call' && event.name === 'browser' && !suppressed.has(event.callId))
      calls.add(event.callId);
    if (event.type !== 'tool/result' || event.isError || !calls.has(event.callId)) continue;
    const parsed = webResearchResultSchema.safeParse(event.value);
    if (
      !parsed.success ||
      parsed.data.sessionId !== sessionId ||
      parsed.data.callId !== event.callId ||
      parsed.data.artifactUri !== webResearchArtifactUri(sessionId, parsed.data.observationId) ||
      (parsed.data.operation === 'web_search'
        ? parsed.data.evidenceClass !== 'discovery' || parsed.data.url !== null
        : parsed.data.operation === 'web_fetch'
          ? parsed.data.evidenceClass !== 'provider-page' ||
            parsed.data.url !== parsed.data.provenance.requestedUrl
          : false)
    )
      continue;
    const result = parsed.data;
    if (
      result.blocks.length !== result.receipt.length ||
      result.blocks.some((block, blockIndex) => {
        const range = result.receipt[blockIndex]!;
        return (
          range.blockId !== block.id ||
          range.start !== block.start ||
          range.end !== block.end ||
          Array.from(block.text).length !== range.end - range.start
        );
      })
    )
      continue;
    deliveries.push({ result, callId: event.callId, seq: index + 1 });
  }
  return deliveries;
}

export async function loadWebResearchObservation(
  blobs: BlobStore,
  events: readonly SessionEvent[],
  sessionId: string,
  observationId: string,
  signal?: AbortSignal,
): Promise<WebResearchObservation> {
  if (
    !webResearchDeliveries(events, sessionId).some(
      ({ result }) => result.observationId === observationId,
    )
  )
    throw new Error('Observation is not authorized by a successful session result');
  signal?.throwIfAborted();
  const uri = webResearchArtifactUri(sessionId, observationId);
  const metadata = await blobs.getMeta(uri);
  if (!metadata || metadata.size > BROWSER_LIMITS.artifact)
    throw new Error('Web research artifact unavailable');
  const bytes = await blobs.get(uri);
  signal?.throwIfAborted();
  if (!bytes || bytes.byteLength > BROWSER_LIMITS.artifact)
    throw new Error('Web research artifact unavailable');
  const parsed = webResearchObservationSchema.parse(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
  );
  if (
    parsed.sessionId !== sessionId ||
    parsed.observationId !== observationId ||
    webResearchHash(parsed) !== parsed.hash ||
    parsed.blocks.some((block, index) => block.id !== `b${index}`)
  )
    throw new Error('Invalid web research integrity');
  return parsed;
}

export function exposedWebResearchRange(
  receipts: readonly BrowserRange[],
  range: BrowserRange,
): boolean {
  let cursor = range.start;
  for (const delivered of receipts
    .filter((item) => item.blockId === range.blockId)
    .sort((a, b) => a.start - b.start)) {
    if (delivered.start > cursor) break;
    if (delivered.end > cursor) cursor = delivered.end;
  }
  return cursor >= range.end;
}
