import { describe, expect, it, vi } from 'vitest';
import { createReadinessCheck } from '../src/readiness.js';

describe('server readiness', () => {
  it('reports an unavailable dependency and recovers on the next probe', async () => {
    const check = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('dependency offline'))
      .mockResolvedValueOnce(undefined);
    const ready = createReadinessCheck([check]);
    await expect(ready()).resolves.toBe(false);
    await expect(ready()).resolves.toBe(true);
  });

  it('bounds response time and shares an outstanding dependency check', async () => {
    let unblock!: () => void;
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const check = vi.fn(() => blocked);
    const ready = createReadinessCheck([check], 10);
    await expect(Promise.all([ready(), ready()])).resolves.toEqual([false, false]);
    await expect(ready()).resolves.toBe(false);
    expect(check).toHaveBeenCalledTimes(1);
    unblock();
    await expect(ready()).resolves.toBe(true);
  });
});
