import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sendMessageParametersSchema, type SessionMeta } from '@trinity-harness/contracts';
import { expect, it } from 'vitest';
import { privateMessageArtifacts } from '../src/private-message-artifacts.js';

it('reads only verified pinned bytes for immutable artifact metadata', async () => {
  const source = {
    sessionId: randomUUID(),
    userId: randomUUID(),
    tenantId: randomUUID(),
    promptId: randomUUID(),
    callId: 'send',
  };
  const meta: SessionMeta = {
    id: source.sessionId,
    tenantId: source.tenantId,
    userId: source.userId,
    title: 'Report',
    kind: 'work',
    scope: 'personal',
    workspaceUri: '/unused/workspace',
    createdAt: new Date().toISOString(),
  };
  const artifactId = randomUUID();
  const version = createHash('sha256').update('immutable').digest('hex');
  const calls: string[] = [];
  const read = privateMessageArtifacts(
    { get: async () => meta },
    '/unused',
    undefined,
    async (_sessionId, requestedId) => {
      calls.push(requestedId);
      return {
        filename: 'report.md',
        bytes: new TextEncoder().encode('immutable'),
        mimeType: 'text/plain',
      };
    },
  );
  const bound = {
    ...source,
    artifactVersions: [
      {
        path: 'report.md',
        version,
        artifactId,
        lineageId: randomUUID(),
        artifactVersion: 1,
      },
    ],
  };
  const [file] = await read(bound, ['report.md'], new AbortController().signal);
  expect(await file?.document.text()).toBe('immutable');
  expect(calls).toEqual([artifactId]);
  await expect(
    read(
      { ...bound, artifactVersions: [{ ...bound.artifactVersions[0]!, version: '0'.repeat(64) }] },
      ['report.md'],
      new AbortController().signal,
    ),
  ).rejects.toThrow('Pinned artifact integrity failure');
  await expect(
    read(
      { ...bound, artifactVersions: [{ path: 'report.md', version, lineageId: randomUUID() }] },
      ['report.md'],
      new AbortController().signal,
    ),
  ).rejects.toThrow('Pinned artifact revisions unavailable');
});

it('accepts optional artifact paths and rejects unsafe or duplicate paths', () => {
  expect(sendMessageParametersSchema.parse({ text: 'Ready.' })).toEqual({ text: 'Ready.' });
  expect(
    sendMessageParametersSchema.parse({ text: 'Ready.', artifacts: ['report.md'] }).artifacts,
  ).toEqual(['report.md']);
  for (const artifacts of [
    ['../report.md'],
    ['/report.md'],
    ['model-context/report.md'],
    ['report.md', 'report.md'],
    ['report\n.md'],
  ]) {
    expect(sendMessageParametersSchema.safeParse({ text: 'Ready.', artifacts }).success).toBe(
      false,
    );
  }
});

it('reads the latest regular workspace documents and rejects missing, private, or unowned files', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'trinity-telegram-artifacts-'));
  const source = {
    sessionId: randomUUID(),
    userId: randomUUID(),
    tenantId: randomUUID(),
    promptId: randomUUID(),
    callId: 'send',
  };
  const workspace = path.join(root, 'sessions', source.userId, source.sessionId);
  const meta: SessionMeta = {
    id: source.sessionId,
    tenantId: source.tenantId,
    userId: source.userId,
    title: 'Report',
    kind: 'work',
    scope: 'personal',
    workspaceUri: workspace,
    createdAt: new Date().toISOString(),
  };
  const read = privateMessageArtifacts({ get: async () => meta }, root);
  const signal = new AbortController().signal;
  try {
    await mkdir(workspace, { recursive: true });
    await writeFile(path.join(workspace, 'report.md'), 'Draft');
    await writeFile(path.join(workspace, 'report.md'), 'Latest report');
    await writeFile(path.join(workspace, '.env'), 'Fixture');
    await symlink('report.md', path.join(workspace, 'alias.md'));
    const [file] = await read(source, ['report.md'], signal);
    expect(file?.filename).toBe('report.md');
    expect(await file?.document.text()).toBe('Latest report');
    const bound = {
      ...source,
      artifactVersions: [
        { path: 'report.md', version: createHash('sha256').update('Latest report').digest('hex') },
      ],
    };
    expect(await (await read(bound, ['report.md'], signal))[0]!.document.text()).toBe(
      'Latest report',
    );
    await writeFile(path.join(workspace, 'report.md'), 'Changed report');
    await expect(read(bound, ['report.md'], signal)).rejects.toThrow();
    await expect(read(source, ['alias.md'], signal)).rejects.toThrow();
    await expect(read(source, ['report.md', 'missing.md'], signal)).rejects.toThrow();
    await expect(read(source, ['.env'], signal)).rejects.toThrow();
    await expect(
      read({ ...source, tenantId: randomUUID() }, ['report.md'], signal),
    ).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
