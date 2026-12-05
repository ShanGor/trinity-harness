import { setTimeout as delay } from 'node:timers/promises';

/** Share outstanding probes so a dependency outage cannot pile up new requests. */
export function createReadinessCheck(
  checks: readonly (() => Promise<unknown>)[],
  timeoutMs = 750,
): () => Promise<boolean> {
  let pending: Promise<boolean> | undefined;
  return async () => {
    pending ??= Promise.allSettled(checks.map(async (check) => check()))
      .then((results) => results.every((result) => result.status === 'fulfilled'))
      .finally(() => {
        pending = undefined;
      });
    const deadline = new AbortController();
    try {
      return await Promise.race([
        pending,
        delay(timeoutMs, false, { ref: false, signal: deadline.signal }),
      ]);
    } finally {
      deadline.abort();
    }
  };
}
