import type {
  BlobStore,
  BrowserRange,
  SessionEvent,
  WebResearchObservation,
} from '@trinity-harness/contracts';
import {
  exposedWebResearchRange,
  loadWebResearchObservation,
  webResearchDeliveries,
} from './web-research-artifacts.js';
import { BrowserSourceError, type ResolvedBrowserSource } from './browser-evidence.js';

function assertPage(
  evidenceClass: WebResearchObservation['evidenceClass'],
): asserts evidenceClass is 'provider-page' {
  if (evidenceClass === 'discovery')
    throw new BrowserSourceError(
      'DISCOVERY_NOT_CITABLE',
      'Search discovery is not a target-page read. Fetch a selected public result and cite delivered Provider Markdown instead.',
    );
}

export async function resolveWebResearchSource(
  source: { observationId: string; blockId: string; start?: number; end?: number },
  events: readonly SessionEvent[],
  promptSeq: number,
  sessionId: string,
  blobs: BlobStore,
  signal?: AbortSignal,
): Promise<ResolvedBrowserSource> {
  const observation = await loadWebResearchObservation(
    blobs,
    events,
    sessionId,
    source.observationId,
    signal,
  );
  assertPage(observation.evidenceClass);
  const block = observation.blocks.find((item) => item.id === source.blockId);
  if (!block) throw new BrowserSourceError('UNKNOWN_BLOCK', 'Unknown evidence block');
  const points = Array.from(block.text);
  const range: BrowserRange = {
    blockId: block.id,
    start: source.start ?? 0,
    end: source.end ?? points.length,
  };
  if (
    !Number.isInteger(range.start) ||
    !Number.isInteger(range.end) ||
    range.start < 0 ||
    range.end <= range.start ||
    range.end > points.length
  )
    throw new BrowserSourceError('INVALID_RANGE', 'Invalid evidence range');
  const quote = points.slice(range.start, range.end).join('');
  if (quote.length > 600)
    throw new BrowserSourceError(
      'RANGE_TOO_LARGE',
      'Select a source range of at most 600 characters',
    );
  const deliveries = webResearchDeliveries(events, sessionId, promptSeq).filter(
    (delivery) => delivery.result.observationId === observation.observationId,
  );
  const valid = deliveries.filter((delivery) =>
    delivery.result.blocks.every((delivered) => {
      const original = observation.blocks.find((item) => item.id === delivered.id);
      return (
        original &&
        Array.from(original.text).slice(delivered.start, delivered.end).join('') ===
          delivered.text &&
        delivery.result.retrievedAt === observation.retrievedAt &&
        delivery.result.providerSourceHash === observation.providerSourceHash
      );
    }),
  );
  const last = valid.at(-1);
  if (
    !last ||
    !exposedWebResearchRange(
      valid.flatMap((delivery) => delivery.result.receipt),
      range,
    )
  )
    throw new BrowserSourceError(
      'RANGE_NOT_EXPOSED',
      'Cited range was not exposed in a successful current-turn provider result',
    );
  const first = valid.find((delivery) =>
    delivery.result.receipt.some(
      (item) => item.blockId === range.blockId && item.end > range.start && item.start < range.end,
    ),
  )!;
  return {
    ...source,
    ...range,
    url: observation.provenance.requestedUrl!,
    quote,
    callId: first.callId,
    evidenceSeq: first.seq,
    artifactUri: last.result.artifactUri,
    capturedAt: observation.retrievedAt,
    evidenceClass: observation.evidenceClass,
    provider: 'deepseek-api',
  };
}

export async function webResearchSourceCandidates(
  source: { observationId: string; blockId: string },
  events: readonly SessionEvent[],
  promptSeq: number,
  sessionId: string,
  blobs: BlobStore,
  signal?: AbortSignal,
): Promise<ResolvedBrowserSource[]> {
  const observation = await loadWebResearchObservation(
    blobs,
    events,
    sessionId,
    source.observationId,
    signal,
  );
  assertPage(observation.evidenceClass);
  const candidates = webResearchDeliveries(events, sessionId, promptSeq)
    .filter((delivery) => delivery.result.observationId === observation.observationId)
    .reverse()
    .flatMap((delivery) =>
      delivery.result.receipt.map((range) => ({
        observationId: delivery.result.observationId,
        ...range,
      })),
    );
  candidates.sort(
    (a, b) => Number(b.blockId === source.blockId) - Number(a.blockId === source.blockId),
  );
  const result: ResolvedBrowserSource[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates.slice(0, 32)) {
    signal?.throwIfAborted();
    const reference = { ...candidate, end: Math.min(candidate.end, candidate.start + 200) };
    const key = JSON.stringify(reference);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      result.push(
        await resolveWebResearchSource(reference, events, promptSeq, sessionId, blobs, signal),
      );
      if (result.length === 4) break;
    } catch {
      signal?.throwIfAborted();
    }
  }
  return result;
}

export async function resolveWebResearchQuote(
  source: { url: string; quote: string; callId?: string },
  events: readonly SessionEvent[],
  promptSeq: number,
  sessionId: string,
  blobs: BlobStore,
  signal?: AbortSignal,
): Promise<ResolvedBrowserSource | null> {
  const deliveries = webResearchDeliveries(events, sessionId, promptSeq).filter(
    (delivery) =>
      delivery.result.evidenceClass === 'provider-page' &&
      delivery.result.url === source.url &&
      (!source.callId || delivery.callId === source.callId),
  );
  const pattern = source.quote
    .trim()
    .split(/\s+/u)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  if (!pattern) return null;
  const observations = new Set(deliveries.map((delivery) => delivery.result.observationId));
  for (const observationId of [...observations].reverse()) {
    signal?.throwIfAborted();
    const observation = await loadWebResearchObservation(
      blobs,
      events,
      sessionId,
      observationId,
      signal,
    );
    const matching = deliveries.filter(
      (delivery) => delivery.result.observationId === observationId,
    );
    for (const block of observation.blocks) {
      const ranges: BrowserRange[] = [];
      for (const receipt of matching
        .flatMap((delivery) => delivery.result.receipt)
        .filter((range) => range.blockId === block.id)
        .sort((a, b) => a.start - b.start)) {
        const previous = ranges.at(-1);
        if (previous && receipt.start <= previous.end)
          previous.end = Math.max(previous.end, receipt.end);
        else ranges.push({ ...receipt });
      }
      const points = Array.from(block.text);
      for (const exposed of ranges) {
        const text = points.slice(exposed.start, exposed.end).join('');
        const match = new RegExp(pattern, 'u').exec(text);
        if (!match) continue;
        const start = exposed.start + Array.from(text.slice(0, match.index)).length;
        const end = start + Array.from(match[0]).length;
        return resolveWebResearchSource(
          { observationId, blockId: block.id, start, end },
          events,
          promptSeq,
          sessionId,
          blobs,
          signal,
        );
      }
    }
  }
  return null;
}
