import { createHash } from 'node:crypto';
import {
  type BrowserArguments,
  type WebResearchObservation,
  type WebResearchResult,
} from '@trinity-harness/contracts';
import { BrowserDriverError as BrowserFailure } from './browser-driver-error.js';
import { webResearchArtifactUri } from './web-research-artifacts.js';
import { moneyAmount, moneyUnits } from '@trinity-harness/shared';

export function deliverWebResearch(
  observation: WebResearchObservation,
  args: Extract<
    BrowserArguments,
    { operation: 'web_search' | 'web_fetch' | 'read_observation' | 'search_observation' }
  >,
  callId: string,
  limit: number,
  previous: readonly WebResearchResult[] = [],
): WebResearchResult | null {
  const saved = args.operation === 'read_observation' || args.operation === 'search_observation';
  const requestedUrl = observation.provenance.requestedUrl;
  const result: WebResearchResult = {
    kind: 'web-research-result-v1',
    operation: args.operation,
    callId,
    sessionId: observation.sessionId,
    observationId: observation.observationId,
    artifactUri: webResearchArtifactUri(observation.sessionId, observation.observationId),
    evidenceClass: observation.evidenceClass,
    provenance: observation.provenance,
    ...(!saved && observation.provenance.kind === 'deepseek-api'
      ? {
          retrievalCost:
            observation.operation === 'fetch' || (observation.discoveryResults?.length ?? 0) > 0
              ? {
                  currency: observation.provenance.rate.currency,
                  amount: moneyAmount(moneyUnits(observation.provenance.rate.perSuccessfulRequest)),
                }
              : null,
        }
      : {}),
    routeReason: observation.routeReason,
    retrievedAt: observation.retrievedAt,
    title: observation.title,
    url: requestedUrl ?? null,
    saved,
    representation: observation.representation,
    coverage: observation.coverage,
    captureTruncated: observation.captureTruncated,
    providerOverReturned: observation.providerOverReturned,
    providerSourceHash: observation.providerSourceHash,
    exclusions: observation.exclusions,
    outline: observation.blocks
      .filter((block) => block.kind === 'heading')
      .slice(0, 16)
      .map((block) => ({ blockId: block.id, title: Array.from(block.text).slice(0, 80).join('') })),
    ...(observation.discoveryResults ? { discoveryResults: observation.discoveryResults } : {}),
    ...(observation.mediaReferences ? { mediaReferences: observation.mediaReferences } : {}),
    contentStatus: 'no-content-delivered',
    duplicateSuppressed: false,
    outputTruncated: false,
    blocks: [],
    receipt: [],
    continuation: null,
    effect: 'none',
  };
  const fits = (): boolean => Buffer.byteLength(JSON.stringify(result)) <= limit;
  let candidates = observation.blocks;
  if (args.operation === 'read_observation') {
    if (
      args.blockIds?.some((id) => !observation.blocks.some((block) => block.id === id)) ||
      (args.sectionId &&
        !observation.blocks.some(
          (block) => block.id === args.sectionId && block.kind === 'heading',
        ))
    )
      throw new BrowserFailure('INVALID_OUTPUT');
    candidates = candidates.filter(
      (block) =>
        (!args.blockIds || args.blockIds.includes(block.id)) &&
        (!args.sectionId || block.sectionId === args.sectionId),
    );
  }
  const cursor = 'cursor' in args ? args.cursor : undefined;
  if (cursor) {
    const index = candidates.findIndex((block) => block.id === cursor.blockId);
    if (index < 0 || cursor.offset > Array.from(candidates[index]!.text).length)
      throw new BrowserFailure('INVALID_OUTPUT');
    candidates = candidates.slice(index);
  }
  const links = candidates
    .filter((block) => args.operation !== 'search_observation' || block.text.includes(args.query))
    .flatMap((block) => block.links.map((link) => ({ blockId: block.id, ...link })));
  if (links.length) {
    result.links = [];
    result.linksTruncated = false;
    const linkBudget = Math.floor(limit / 3);
    for (const link of links) {
      result.links.push(link);
      if (
        result.links.length > 20 ||
        Buffer.byteLength(JSON.stringify(result.links)) > linkBudget
      ) {
        result.links.pop();
        result.linksTruncated = true;
      }
    }
  }
  if (!saved && args.operation === 'web_search') {
    result.discovery = {
      kind: 'search',
      destinationKeys: (result.links ?? []).map((link) => {
        const url = new URL(link.url);
        url.hash = '';
        return createHash('sha256').update(url.href).digest('hex');
      }),
      complete: !result.linksTruncated && !result.captureTruncated && !result.providerOverReturned,
    };
  }
  result.continuation = candidates.length
    ? { blockId: candidates[0]!.id, offset: cursor?.offset ?? 0 }
    : null;
  const metadataLimit = limit - (candidates.length ? Math.min(2048, Math.floor(limit / 2)) : 0);
  const metadataFits = (): boolean => Buffer.byteLength(JSON.stringify(result)) <= metadataLimit;
  while (!metadataFits() && result.discoveryResults?.length) result.discoveryResults.pop();
  while (!metadataFits() && result.mediaReferences?.length) result.mediaReferences.pop();
  while (!metadataFits() && result.outline.length) result.outline.pop();
  if (!fits()) return null;
  let exhausted = true;
  for (const block of candidates) {
    const points = Array.from(block.text);
    let start = cursor?.blockId === block.id ? cursor.offset : 0;
    const covered = previous
      .filter((item) => item.observationId === observation.observationId)
      .flatMap((item) => item.receipt)
      .filter((range) => range.blockId === block.id)
      .sort((a, b) => a.start - b.start);
    let searchEnd = points.length;
    if (args.operation === 'search_observation') {
      let found = block.text.indexOf(args.query, points.slice(0, start).join('').length);
      let matchStart = -1;
      while (found >= 0) {
        const begin = Array.from(block.text.slice(0, found)).length;
        const end = begin + Array.from(args.query).length;
        let seenThrough = begin;
        for (const range of covered) {
          if (range.start > seenThrough) break;
          if (range.end > seenThrough) seenThrough = range.end;
        }
        if (seenThrough < end) {
          matchStart = begin;
          searchEnd = Math.min(points.length, end + 80);
          break;
        }
        result.duplicateSuppressed = true;
        found = block.text.indexOf(args.query, found + args.query.length);
      }
      if (matchStart < 0) continue;
      start = Math.max(start, matchStart - 80);
    }
    for (const range of covered)
      if (range.start <= start && range.end > start) {
        start = range.end;
        result.duplicateSuppressed = true;
      }
    if (start >= points.length) continue;
    let end = searchEnd;
    const next = covered.find((range) => range.start > start);
    if (next) end = Math.min(end, next.start);
    const item = { id: block.id, kind: block.kind, text: '', start, end: start };
    const range = { blockId: block.id, start, end: start };
    const previousContinuation = result.continuation;
    result.blocks.push(item);
    result.receipt.push(range);
    const setEnd = (offset: number): void => {
      item.text = points.slice(start, offset).join('');
      item.end = offset;
      range.end = offset;
      result.continuation = { blockId: block.id, offset };
    };
    let low = start;
    let high = end;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      setEnd(mid);
      if (fits()) low = mid;
      else high = mid - 1;
    }
    setEnd(low);
    if (low === start) {
      result.blocks.pop();
      result.receipt.pop();
      result.continuation = previousContinuation;
      exhausted = false;
      break;
    }
    if (low < points.length) {
      exhausted = false;
      break;
    }
  }
  if (exhausted) result.continuation = null;
  result.outputTruncated = result.continuation !== null;
  if (result.blocks.length) result.contentStatus = 'text-delivered';
  if (!fits()) return null;
  return result;
}
