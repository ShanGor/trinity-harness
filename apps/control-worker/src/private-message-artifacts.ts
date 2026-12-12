import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  privateMessageArtifactsSchema,
  type GuestRequestPort,
  type ReadPrivateMessageArtifacts,
  type SessionMetaStore,
} from '@trinity-harness/contracts';
import { isSensitiveFilePath, LocalSandbox, RemoteSandbox } from '@trinity-harness/core';

export function privateMessageArtifacts(
  metas: Pick<SessionMetaStore, 'get'>,
  workspaceRoot: string,
  guest?: GuestRequestPort,
  readPinned?: (
    sessionId: string,
    artifactId: string,
    signal: AbortSignal,
  ) => Promise<{ filename: string; bytes: Uint8Array; mimeType: string }>,
): ReadPrivateMessageArtifacts {
  return async (source, requested, signal) => {
    const paths = privateMessageArtifactsSchema.parse(requested);
    if (paths.some(isSensitiveFilePath)) throw new Error('Protected workspace document');
    const meta = await metas.get(source.sessionId);
    if (
      !meta?.workspaceUri ||
      meta.closedAt ||
      meta.scope !== 'personal' ||
      meta.userId !== source.userId ||
      meta.tenantId !== source.tenantId
    )
      throw new Error('Workspace unavailable');

    if (
      source.artifactVersions?.some(
        (item) => item.artifactId || item.lineageId || item.artifactVersion,
      )
    ) {
      if (
        !readPinned ||
        source.artifactVersions.length !== paths.length ||
        source.artifactVersions.some((item) => !item.artifactId)
      )
        throw new Error('Pinned artifact revisions unavailable');
      const files = await Promise.all(
        paths.map(async (relativePath) => {
          const expected = source.artifactVersions?.find((item) => item.path === relativePath);
          if (!expected?.artifactId) throw new Error('Pinned artifact revision unavailable');
          const file = await readPinned(source.sessionId, expected.artifactId, signal);
          if (createHash('sha256').update(file.bytes).digest('hex') !== expected.version)
            throw new Error('Pinned artifact integrity failure');
          return {
            filename: path.posix.basename(relativePath),
            document: new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }),
          };
        }),
      );
      const current = await metas.get(source.sessionId);
      if (current?.closedAt || current?.workspaceUri !== meta.workspaceUri)
        throw new Error('Workspace access changed');
      return files;
    }

    const relativeWorkspace = path.relative(
      path.resolve(workspaceRoot),
      path.resolve(meta.workspaceUri),
    );
    const personal = meta.userId;
    const automatic = path.join('sessions', meta.userId, meta.id);
    if (
      relativeWorkspace !== automatic &&
      relativeWorkspace !== personal &&
      !relativeWorkspace.startsWith(personal + path.sep)
    )
      throw new Error('Workspace binding unavailable');

    let sandbox: LocalSandbox | RemoteSandbox;
    if (guest) {
      sandbox = new RemoteSandbox(guest, meta.id);
    } else {
      const root = await realpath(workspaceRoot);
      const bound = await realpath(meta.workspaceUri);
      if (bound !== path.join(root, relativeWorkspace))
        throw new Error('Workspace binding unavailable');
      sandbox = new LocalSandbox(bound);
    }

    const deadline = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
    const results = await Promise.allSettled(
      paths.map(async (relativePath) => {
        const file = await sandbox.workspaceDocument(
          { operation: 'read', path: relativePath },
          deadline,
        );
        const bytes =
          file.base64 !== undefined
            ? Buffer.from(file.base64, 'base64')
            : file.text !== undefined
              ? Buffer.from(file.text, 'utf8')
              : undefined;
        if (!bytes) throw new Error('Workspace document unavailable');
        const expected = source.artifactVersions?.find((item) => item.path === relativePath);
        if (
          source.artifactVersions &&
          (!expected || createHash('sha256').update(bytes).digest('hex') !== expected.version)
        )
          throw new Error('Workspace document changed');
        return {
          filename: path.posix.basename(relativePath),
          document: new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }),
        };
      }),
    );
    return results.map((result) => {
      if (result.status === 'rejected') throw new Error('Workspace document unavailable');
      return result.value;
    });
  };
}
