import { expect, it, vi } from 'vitest';
import { S3BlobStore } from '../src/blob/s3-blob-store.js';

it('uses bounded signed S3 requests and verifies immutable existing bytes', async () => {
  const requests: { method: string; url: string; authorization: string; body?: Uint8Array }[] = [];
  const objects = new Map<string, Uint8Array>();
  const store = new S3BlobStore({
    bucket: 'test-bucket',
    region: 'test-region',
    endpoint: 'https://minio.example.test/base',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      const body = init?.body
        ? new Uint8Array(await new Response(init.body).arrayBuffer())
        : undefined;
      requests.push({
        method,
        url: url.toString(),
        authorization: String(new Headers(init?.headers).get('authorization')),
        ...(body ? { body } : {}),
      });
      const key = url.pathname.split('/').slice(3).join('/');
      if (method === 'PUT') {
        if (new Headers(init?.headers).get('if-none-match') === '*' && objects.has(key))
          return new Response(null, { status: 412 });
        objects.set(key, body ?? new Uint8Array());
        return new Response(null, { status: 200 });
      }
      if (method === 'GET') {
        const bytes = objects.get(key);
        return bytes
          ? new Response(new Uint8Array(bytes), {
              status: 200,
              headers: { 'content-length': String(bytes.length) },
            })
          : new Response(null, { status: 404 });
      }
      if (method === 'HEAD') {
        const bytes = objects.get(key);
        return bytes
          ? new Response(null, {
              status: 200,
              headers: { 'content-length': String(bytes.length), 'content-type': 'text/plain' },
            })
          : new Response(null, { status: 404 });
      }
      if (method === 'DELETE') {
        objects.delete(key);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 400 });
    },
  });
  const data = new TextEncoder().encode('immutable');
  await store.putImmutable('workspace-revisions/w/objects/hash', data);
  await store.putImmutable('workspace-revisions/w/objects/hash', data);
  expect(await store.get('workspace-revisions/w/objects/hash')).toEqual(data);
  expect((await store.getMeta('workspace-revisions/w/objects/hash'))?.size).toBe(data.length);
  await expect(
    store.putImmutable('workspace-revisions/w/objects/hash', new TextEncoder().encode('different')),
  ).rejects.toThrow('mismatch');
  expect(
    requests.every((request) =>
      request.authorization.includes('AWS4-HMAC-SHA256 Credential=access/'),
    ),
  ).toBe(true);
  expect(requests.every((request) => request.url.startsWith('https://minio.example.test/'))).toBe(
    true,
  );
  await store.delete('workspace-revisions/w/objects/hash');
  expect(await store.get('workspace-revisions/w/objects/hash')).toBeNull();
});

it('matches a fixed SigV4 GET vector', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2013-05-24T00:00:00.000Z'));
    let authorization: string | null = null;
    let amzDate: string | null = null;
    const store = new S3BlobStore({
      bucket: 'examplebucket',
      region: 'us-east-1',
      credentials: {
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      },
      fetch: async (input, init) => {
        expect(String(input)).toBe('https://examplebucket.s3.us-east-1.amazonaws.com/test.txt');
        const headers = new Headers(init?.headers);
        authorization = headers.get('authorization');
        amzDate = headers.get('x-amz-date');
        expect(headers.get('host')).toBe('examplebucket.s3.us-east-1.amazonaws.com');
        expect(headers.get('x-amz-content-sha256')).toBe(
          'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        );
        return new Response(new Uint8Array(), {
          status: 200,
          headers: { 'content-length': '0' },
        });
      },
    });

    expect(await store.get('test.txt')).toEqual(new Uint8Array());
    expect(amzDate).toBe('20130524T000000Z');
    expect(authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=2e46714501b0d9bc603dc14b792d5c58689e101d7de843b268d12fa638eb4bda',
    );
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  { label: 'chunked response without a length', declaredLength: undefined },
  { label: 'response that understates its length', declaredLength: '3' },
])('cancels a $label at maxBytes + 1', async ({ declaredLength }) => {
  let cancelled = false;
  const store = new S3BlobStore({
    bucket: 'test-bucket',
    region: 'test-region',
    endpoint: 'https://minio.example.test',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    maxBytes: 5,
    fetch: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2]));
            controller.enqueue(new Uint8Array([3, 4, 5, 6]));
          },
          cancel() {
            cancelled = true;
          },
        }),
        {
          status: 200,
          headers: declaredLength ? { 'content-length': declaredLength } : undefined,
        },
      ),
  });

  await expect(store.get('chunked')).rejects.toThrow('Object exceeds platform limit');
  expect(cancelled).toBe(true);
});

it.each([
  { label: 'overstates', declaredLength: '4', bytes: [1, 2, 3] },
  { label: 'understates', declaredLength: '2', bytes: [1, 2, 3] },
])('rejects a response that $label its completed length', async ({ declaredLength, bytes }) => {
  const store = new S3BlobStore({
    bucket: 'test-bucket',
    region: 'test-region',
    endpoint: 'https://minio.example.test',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    maxBytes: 5,
    fetch: async () =>
      new Response(new Uint8Array(bytes), {
        status: 200,
        headers: { 'content-length': declaredLength },
      }),
  });

  await expect(store.get('wrong-length')).rejects.toThrow('Object content length mismatch');
});

it('cancels response bodies on HTTP and declared-length errors', async () => {
  const cancellations: string[] = [];
  const body = (name: string): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
      cancel() {
        cancellations.push(name);
      },
    });
  const store = new S3BlobStore({
    bucket: 'test-bucket',
    region: 'test-region',
    endpoint: 'https://minio.example.test',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    maxBytes: 5,
    fetch: async (input) => {
      const key = new URL(String(input)).pathname.split('/').at(-1);
      return key === 'http-error'
        ? new Response(body('http'), { status: 500 })
        : new Response(body('length'), { status: 200, headers: { 'content-length': '6' } });
    },
  });

  await expect(store.get('http-error')).rejects.toThrow('Object read failed (500)');
  await expect(store.get('length-error')).rejects.toThrow('Object exceeds platform limit');
  expect(cancellations).toEqual(['http', 'length']);
});

it('propagates cancellation to an in-flight request', async () => {
  const controller = new AbortController();
  let requestSignal: AbortSignal | undefined;
  const store = new S3BlobStore({
    bucket: 'test-bucket',
    region: 'test-region',
    endpoint: 'https://minio.example.test',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    fetch: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error('Missing request signal'));
          return;
        }
        requestSignal = signal;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  });

  const pending = store.get('abort-me', controller.signal);
  expect(requestSignal).toBeDefined();
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(requestSignal?.aborted).toBe(true);
});

it('aborts a stalled request at the configured timeout', async () => {
  let requestSignal: AbortSignal | undefined;
  const store = new S3BlobStore({
    bucket: 'test-bucket',
    region: 'test-region',
    endpoint: 'https://minio.example.test',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    requestTimeoutMs: 5,
    fetch: (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error('Missing request signal'));
          return;
        }
        requestSignal = signal;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  });

  await expect(store.get('timeout')).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(requestSignal?.aborted).toBe(true);
});

it('cancels a response stream when aborted between chunks', async () => {
  const controller = new AbortController();
  let pulls = 0;
  let cancelled = false;
  const store = new S3BlobStore({
    bucket: 'test-bucket',
    region: 'test-region',
    endpoint: 'https://minio.example.test',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    fetch: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(stream) {
            pulls += 1;
            if (pulls === 1) stream.enqueue(new Uint8Array([1]));
            else controller.abort();
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200 },
      ),
  });

  await expect(store.get('stream-abort', controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(pulls).toBe(2);
  expect(cancelled).toBe(true);
});

it('rejects unsafe buckets, prefixes and keys before any request', async () => {
  const requestFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
  const base = {
    region: 'test-region',
    endpoint: 'https://minio.example.test/base',
    credentials: { accessKeyId: 'access', secretAccessKey: 'secret' },
    fetch: requestFetch,
  };
  for (const bucket of ['ab', 'Team-bucket', 'team/bucket', 'team..bucket', '192.168.0.1']) {
    expect(() => new S3BlobStore({ ...base, bucket })).toThrow('Invalid S3 bucket');
  }
  for (const prefix of ['../escape', 'team/../shared', 'team//shared', 'team\\shared']) {
    expect(() => new S3BlobStore({ ...base, bucket: 'test-bucket', prefix })).toThrow(
      'Invalid S3 prefix',
    );
  }
  const store = new S3BlobStore({ ...base, bucket: 'test-bucket' });
  for (const key of [
    '',
    '/absolute',
    '../escape',
    'team/../shared',
    'team//shared',
    'team\\shared',
  ]) {
    await expect(store.get(key)).rejects.toThrow('Invalid object key');
  }
  const controller = new AbortController();
  controller.abort();
  await expect(store.get('valid', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(requestFetch).not.toHaveBeenCalled();

  const prefixed = new S3BlobStore({
    ...base,
    bucket: 'test-bucket',
    prefix: '/tenant/artifacts/',
  });
  expect(await prefixed.get('folder/object')).toBeNull();
  expect(new URL(String(requestFetch.mock.calls[0]?.[0])).pathname).toBe(
    '/base/test-bucket/tenant/artifacts/folder/object',
  );
});
