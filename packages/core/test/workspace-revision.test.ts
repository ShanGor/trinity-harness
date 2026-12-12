import { mkdtemp, readFile, writeFile, stat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { newId } from '@trinity-harness/shared';
import type {
  ArtifactLineage,
  ArtifactRevision,
  ArtifactRevisionStore,
  WorkspaceCatalog,
  WorkspaceRevision,
  WorkspaceRevisionStore,
} from '@trinity-harness/contracts';
import { LocalBlobStore } from '../src/blob/local-blob-store.js';
import { LocalSandbox } from '../src/sandbox/local-sandbox.js';
import { WorkspaceRevisionService } from '../src/workspace/workspace-revisions.js';
import { ArtifactRevisionService } from '../src/workspace/artifact-revisions.js';
import { MemorySessionStore } from '../src/session/memory-session-store.js';

const roots: string[] = [];
afterEach(async () => {
  const { rm } = await import('node:fs/promises');
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function temporary(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'trinity-workspace-test-'));
  roots.push(root);
  return root;
}
function summary() {
  return { added: 0, modified: 0, deleted: 0, files: 0, bytes: 0 };
}

function workspaceStore(): WorkspaceRevisionStore {
  const catalogs = new Map<string, WorkspaceCatalog>();
  const revisions = new Map<string, WorkspaceRevision>();
  const hashes = new Map<string, Set<string>>();
  return {
    async ensure(identity) {
      const existing = [...catalogs.values()].find(
        (item) =>
          item.tenantId === identity.tenantId && item.workspaceUri === identity.workspaceUri,
      );
      if (existing) return existing;
      const created: WorkspaceCatalog = {
        id: newId(),
        tenantId: identity.tenantId,
        workspaceUri: identity.workspaceUri,
        nextSequence: 1,
        generation: 0,
        executionFence: 0,
        createdAt: new Date().toISOString(),
      };
      catalogs.set(created.id, created);
      return created;
    },
    async get(id) {
      return catalogs.get(id) ?? null;
    },
    async exclusive(_id, run) {
      return run();
    },
    async beginExecution(input) {
      const owner = catalogs.get(input.workspaceId)!;
      const fence = owner.executionFence + 1;
      const previous = owner.activeAttemptId
        ? {
            attemptId: owner.activeAttemptId,
            sessionId: owner.activeSessionId!,
            promptId: owner.activePromptId!,
          }
        : undefined;
      catalogs.set(owner.id, {
        ...owner,
        executionFence: fence,
        activeAttemptId: input.attemptId,
        activeSessionId: input.sessionId,
        activePromptId: input.promptId,
      });
      return {
        attemptId: input.attemptId,
        sessionId: input.sessionId,
        promptId: input.promptId,
        fence,
        ...(previous ? { previous } : {}),
      };
    },
    async endExecution(workspaceId, attemptId) {
      const owner = catalogs.get(workspaceId);
      if (owner?.activeAttemptId === attemptId)
        catalogs.set(workspaceId, {
          ...owner,
          activeAttemptId: undefined,
          activeSessionId: undefined,
          activePromptId: undefined,
        });
    },
    async findByOperation(workspaceId, operationId) {
      return (
        [...revisions.values()].find(
          (item) => item.workspaceId === workspaceId && item.operationId === operationId,
        ) ?? null
      );
    },
    async reserve(input) {
      const owner = catalogs.get(input.workspaceId)!;
      const revision: WorkspaceRevision = {
        id: newId(),
        workspaceId: input.workspaceId,
        sequence: owner.nextSequence++,
        operationId: input.operationId,
        source: input.source,
        state: 'committing',
        summary: summary(),
        createdAt: new Date().toISOString(),
        offloadAttempts: 0,
      };
      revisions.set(revision.id, revision);
      return revision;
    },
    async markLocalCommitted(input) {
      const current = revisions.get(input.revisionId)!;
      const updated: WorkspaceRevision = {
        ...current,
        state: 'local_committed',
        manifestHash: input.manifestHash,
        summary: input.summary,
        committedAt: new Date().toISOString(),
      };
      revisions.set(updated.id, updated);
      hashes.set(updated.id, new Set(input.objectHashes));
      const owner = catalogs.get(updated.workspaceId)!;
      catalogs.set(owner.id, {
        ...owner,
        latestRevisionId: updated.id,
        generation: owner.generation + 1,
      });
      return updated;
    },
    async markFailed(id, failureCode) {
      const updated = { ...revisions.get(id)!, state: 'failed' as const, failureCode };
      revisions.set(id, updated);
      return updated;
    },
    async markDurable(input) {
      const current = revisions.get(input.revisionId)!;
      const updated: WorkspaceRevision = {
        ...current,
        state: 'durable',
        manifestUri: input.manifestUri,
        changesUri: input.changesUri,
        durableAt: new Date().toISOString(),
      };
      revisions.set(updated.id, updated);
      const owner = catalogs.get(updated.workspaceId)!;
      catalogs.set(owner.id, { ...owner, latestDurableRevisionId: updated.id });
      return updated;
    },
    async claimOffload() {
      return true;
    },
    async scheduleOffload(id, offloadAfter, failureCode) {
      const current = revisions.get(id)!;
      revisions.set(id, {
        ...current,
        offloadAfter: offloadAfter.toISOString(),
        failureCode,
        offloadAttempts: current.offloadAttempts + 1,
      });
    },
    async dueStorageWork() {
      return [];
    },
    async list(workspaceId, limit = 20) {
      return [...revisions.values()]
        .filter((item) => item.workspaceId === workspaceId && item.state !== 'committing')
        .sort((a, b) => b.sequence - a.sequence)
        .slice(0, limit);
    },
    async revision(id) {
      return revisions.get(id) ?? null;
    },
    async latest(workspaceId) {
      return (
        [...revisions.values()]
          .filter(
            (item) =>
              item.workspaceId === workspaceId &&
              ['local_committed', 'durable'].includes(item.state),
          )
          .sort((a, b) => b.sequence - a.sequence)[0] ?? null
      );
    },
    async evictBefore() {
      return [];
    },
    async evictionHashes() {
      return new Set<string>();
    },
    async finishEviction() {
      return;
    },
    async hashesReferencedByRetainedRevisions() {
      return new Set([...hashes.values()].flatMap((items) => [...items]));
    },
  };
}

function artifactStore(): ArtifactRevisionStore {
  const revisions = new Map<string, ArtifactRevision>();
  const lineages = new Map<string, ArtifactLineage>();
  const pins = new Map<string, Set<string>>();
  const operationIds = new Map<string, string>();
  return {
    async exclusive(_id, run) {
      return run();
    },
    async publish(input) {
      const prior = await this.byOperation(input.workspaceId, input.operationId);
      if (prior.length) return prior;
      const result = [];
      for (const file of input.files) {
        let lineage = [...lineages.values()].find(
          (item) => item.workspaceId === input.workspaceId && item.path === file.path,
        );
        if (!lineage) {
          lineage = {
            id: newId(),
            workspaceId: input.workspaceId,
            path: file.path,
            createdAt: new Date().toISOString(),
          };
          lineages.set(lineage.id, lineage);
        }
        const version =
          [...revisions.values()].filter((item) => item.lineageId === lineage!.id).length + 1;
        const revision = {
          id: newId(),
          lineageId: lineage.id,
          workspaceId: input.workspaceId,
          version,
          hash: file.hash,
          size: file.size,
          mimeType: file.mimeType,
          sourcePath: file.path,
          ...(file.sourceWorkspaceRevisionId
            ? { sourceWorkspaceRevisionId: file.sourceWorkspaceRevisionId }
            : {}),
          source: input.source,
          createdAt: new Date().toISOString(),
        };
        revisions.set(revision.id, revision);
        operationIds.set(revision.id, input.operationId);
        result.push(revision);
      }
      return result;
    },
    async byOperation(workspaceId, operationId) {
      return [...revisions.values()]
        .filter(
          (item) => item.workspaceId === workspaceId && operationIds.get(item.id) === operationId,
        )
        .sort((left, right) => left.sourcePath.localeCompare(right.sourcePath));
    },
    async revision(workspaceId, revisionId) {
      const item = revisions.get(revisionId);
      return item?.workspaceId === workspaceId ? item : null;
    },
    async revisions(workspaceId, ids) {
      return [...revisions.values()].filter(
        (item) => item.workspaceId === workspaceId && ids.includes(item.id),
      );
    },
    async lineages(workspaceId, includeDeleted = false) {
      return [...lineages.values()].filter(
        (item) => item.workspaceId === workspaceId && (includeDeleted || !item.deletedAt),
      );
    },
    async history(workspaceId, lineageId) {
      const lineage = lineages.get(lineageId);
      if (!lineage || lineage.workspaceId !== workspaceId) return null;
      return {
        lineage,
        revisions: [...revisions.values()]
          .filter((item) => item.lineageId === lineageId)
          .sort((a, b) => b.version - a.version),
      };
    },
    async setDeleted(input) {
      const selected = [...revisions.values()].filter(
        (item) =>
          item.lineageId === input.lineageId && (!input.revisionId || item.id === input.revisionId),
      );
      const purgeAfter = new Date(input.now.getTime() + input.retentionMs).toISOString();
      if (input.revisionId) {
        for (const item of selected)
          revisions.set(item.id, {
            ...item,
            ...(input.deleted
              ? { deletedAt: input.now.toISOString(), purgeAfter }
              : { deletedAt: undefined, purgeAfter: undefined }),
          });
      } else {
        const line = lineages.get(input.lineageId)!;
        lineages.set(line.id, {
          ...line,
          ...(input.deleted
            ? { deletedAt: input.now.toISOString(), purgeAfter }
            : { deletedAt: undefined, purgeAfter: undefined }),
        });
      }
      return selected.map((item) => revisions.get(item.id)!);
    },
    async expired() {
      return [];
    },
    async markPurged(ids, at) {
      for (const id of ids)
        revisions.set(id, { ...revisions.get(id)!, purgedAt: at.toISOString() });
    },
    async purge(input) {
      const eligible = input.revisionIds
        .map((id) => revisions.get(id))
        .filter((item): item is ArtifactRevision => {
          if (!item || item.purgedAt || input.workspaceId !== item.workspaceId) return false;
          if ([...pins.values()].some((items) => items.has(item.id))) return false;
          const line = lineages.get(item.lineageId);
          const revisionExpired =
            item.deletedAt && item.purgeAfter && Date.parse(item.purgeAfter) <= input.now.getTime();
          const lineageExpired =
            line?.deletedAt &&
            line.purgeAfter &&
            Date.parse(line.purgeAfter) <= input.now.getTime();
          return !!(revisionExpired || lineageExpired);
        });
      const eligibleIds = new Set(eligible.map((item) => item.id));
      const artifactHashes = new Set(
        [...revisions.values()]
          .filter((item) => !item.purgedAt && !eligibleIds.has(item.id))
          .map((item) => item.hash),
      );
      for (const hash of new Set(eligible.map((item) => item.hash)))
        if (!artifactHashes.has(hash) && !input.workspaceHashes.has(hash))
          await input.deleteBytes(hash);
      return eligible.map((item) => {
        const purged = { ...item, purgedAt: input.now.toISOString() };
        revisions.set(item.id, purged);
        return purged;
      });
    },
    async hashesReferencedByArtifacts() {
      return new Set(
        [...revisions.values()].filter((item) => !item.purgedAt).map((item) => item.hash),
      );
    },
    async activeDeliveryReferences(ids) {
      return ids.filter((id) => [...pins.values()].some((items) => items.has(id)));
    },
    async pinDeliveries(input) {
      const key = `${input.deliveryKind}:${input.deliveryId}`;
      pins.set(key, new Set([...(pins.get(key) ?? []), ...input.revisionIds]));
    },
    async releaseDeliveries(kind, id) {
      pins.delete(`${kind}:${id}`);
    },
    async deliveryReferences() {
      return [];
    },
  };
}

describe('workspace revisions and artifacts', () => {
  it('captures complete turns, offloads, materializes and restores with safety', async () => {
    const root = await temporary();
    const blobs = new LocalBlobStore(await temporary());
    const store = workspaceStore();
    const artifacts = artifactStore();
    // Operation IDs are needed by publication; retain them in the fake records.
    const originalPublish = artifacts.publish.bind(artifacts);
    const operationIds = new Map<string, string>();
    artifacts.publish = async (input) => {
      const result = await originalPublish(input);
      result.forEach((item) => operationIds.set(item.id, input.operationId));
      return result;
    };
    artifacts.byOperation = async (workspaceId, operationId) => {
      const found = await artifacts.revisions(
        workspaceId,
        [...operationIds.entries()].filter(([, op]) => op === operationId).map(([id]) => id),
      );
      return found;
    };
    const options = {
      revisionLimit: 20,
      quotaBytes: 10_000_000,
      maxFileBytes: 1_000_000,
      maxEntries: 1000,
      maxDepth: 20,
      topology: 'single-node' as const,
      scratchConfigured: true,
    };
    const service = new WorkspaceRevisionService(store, artifacts, blobs, options);
    const artifactService = new ArtifactRevisionService(
      artifacts,
      store,
      service,
      blobs,
      86_400_000,
    );
    const identity = { tenantId: newId(), workspaceUri: root };
    const sandbox = new LocalSandbox(root);
    await writeFile(path.join(root, 'report.txt'), 'first');
    await sandbox.exec("printf 'ignored' > ignored.tmp");
    const first = await service.commit({
      workspace: identity,
      sandbox,
      source: { kind: 'turn' },
      operationId: newId(),
    });
    expect(first.state).toBe('local_committed');
    const turns = path.join(root, 'model-context', 'workspace-revisions', 'turns');
    const changesFile = path.join(
      turns,
      (await readdir(turns)).find((name) => name.endsWith(first.id))!,
      'changes.json',
    );
    const original = await readFile(changesFile);
    await writeFile(changesFile, '[]');
    await expect(service.show(first.workspaceId, first.id, sandbox)).rejects.toThrow('integrity');
    await writeFile(changesFile, original);
    expect(
      (await service.show(first.workspaceId, first.id, sandbox)).changes.length,
    ).toBeGreaterThan(0);
    expect((await service.offload(first.workspaceId, first.id, sandbox)).state).toBe('durable');
    await writeFile(path.join(root, 'report.txt'), 'second');
    await writeFile(path.join(root, 'extra.txt'), 'extra');
    const second = await service.commit({
      workspace: identity,
      sandbox,
      source: { kind: 'turn' },
      operationId: newId(),
    });
    await service.offload(second.workspaceId, second.id, sandbox);
    const replacement = await temporary();
    const interrupted = new LocalSandbox(replacement);
    const dispatch = interrupted.workspaceRevision.bind(interrupted);
    interrupted.workspaceRevision = async (request, signal) => {
      if (request.operation === 'restore') throw new Error('interrupted after install');
      return dispatch(request, signal);
    };
    await expect(
      service.materialize({ workspace: identity, sandbox: interrupted }),
    ).rejects.toThrow('interrupted after install');
    expect(await dispatch({ operation: 'inspect' })).toMatchObject({ materializing: true });
    const materialized = await service.materialize({
      workspace: identity,
      sandbox: new LocalSandbox(replacement),
    });
    expect(materialized.revision?.id).toBe(second.id);
    expect(await readFile(path.join(replacement, 'report.txt'), 'utf8')).toBe('second');
    const restored = await service.restore({
      workspace: identity,
      sandbox,
      workspaceId: first.workspaceId,
      revisionId: first.id,
      source: { kind: 'restore' },
      operationId: newId(),
    });
    expect(restored.safety.state).toBe('durable');
    expect(restored.restored.state).toBe('durable');
    expect(restored.restored.id).not.toBe(first.id);
    expect(await readFile(path.join(root, 'report.txt'), 'utf8')).toBe('first');
    await expect(stat(path.join(root, 'extra.txt'))).rejects.toThrow();

    const published = await artifactService.publish({
      workspace: identity,
      sandbox,
      operationId: newId(),
      source: { kind: 'publish', checkpoint: 'final_response' },
      files: [
        {
          path: 'report.txt',
          version: (await import('node:crypto')).createHash('sha256').update('first').digest('hex'),
        },
      ],
    });
    await writeFile(path.join(root, 'report.txt'), 'later workspace edit');
    expect(
      new TextDecoder().decode(
        (await artifactService.read(first.workspaceId, published[0]!.id)).bytes,
      ),
    ).toBe('first');
    await artifactService.delete({
      workspaceId: first.workspaceId,
      lineageId: published[0]!.lineageId,
      revisionId: published[0]!.id,
      operationId: newId(),
    });
    await artifactService.undelete({
      workspaceId: first.workspaceId,
      lineageId: published[0]!.lineageId,
      revisionId: published[0]!.id,
      operationId: newId(),
    });
    const restoreInput = {
      workspace: identity,
      sandbox,
      workspaceId: first.workspaceId,
      revisionId: published[0]!.id,
      operationId: newId(),
    };
    const receipt = await artifactService.restore(restoreInput);
    expect(receipt.restored.state).toBe('durable');
    expect(await readFile(path.join(root, 'report.txt'), 'utf8')).toBe('first');
    await writeFile(path.join(root, 'report.txt'), 'newer');
    expect((await artifactService.restore(restoreInput)).restored.id).toBe(receipt.restored.id);
    await expect(artifactService.restore({ ...restoreInput, revisionId: newId() })).rejects.toThrow(
      'target conflict',
    );
    expect(await readFile(path.join(root, 'report.txt'), 'utf8')).toBe('newer');
  }, 60_000);

  it('reuses canonical publication fingerprints and repairs only a missing event', async () => {
    const root = await temporary();
    await writeFile(path.join(root, 'z.txt'), 'zulu');
    await writeFile(path.join(root, 'a.txt'), 'alpha');
    const blobs = new LocalBlobStore(await temporary());
    const workspaces = workspaceStore();
    const artifacts = artifactStore();
    const revisions = new WorkspaceRevisionService(workspaces, artifacts, blobs, {
      revisionLimit: 20,
      quotaBytes: 10_000_000,
      maxFileBytes: 1_000_000,
      maxEntries: 1000,
      maxDepth: 20,
      topology: 'single-node',
      scratchConfigured: true,
    });
    const identity = { tenantId: newId(), workspaceUri: root };
    const sandbox = new LocalSandbox(root);
    const operationId = newId();
    const sessionId = newId();
    const source = { kind: 'publish' as const, checkpoint: 'final_response' as const, sessionId };
    const initial = new ArtifactRevisionService(
      artifacts,
      workspaces,
      revisions,
      blobs,
      86_400_000,
    );
    const published = await initial.publish({
      workspace: identity,
      sandbox,
      operationId,
      source,
      files: [{ path: 'z.txt' }, { path: 'a.txt' }],
    });
    const ids = new Map(published.map((item) => [item.sourcePath, item.id]));
    const hashes = {
      'a.txt': createHash('sha256').update('alpha').digest('hex'),
      'z.txt': createHash('sha256').update('zulu').digest('hex'),
    };
    await writeFile(path.join(root, 'z.txt'), 'later mutable edit');
    const sessions = new MemorySessionStore();
    const repaired = new ArtifactRevisionService(
      artifacts,
      workspaces,
      revisions,
      blobs,
      86_400_000,
      5 * 1024 * 1024,
      sessions,
    );
    const retry = () =>
      repaired.publish({
        workspace: identity,
        sandbox,
        operationId,
        source,
        files: [
          { path: 'z.txt', version: hashes['z.txt'] },
          { path: 'a.txt', version: hashes['a.txt'] },
        ],
      });
    const reused = await retry();
    expect(new Map(reused.map((item) => [item.sourcePath, item.id]))).toEqual(ids);
    expect(
      (await sessions.load(sessionId)).filter((e) => e.type === 'artifact/revision_published'),
    ).toHaveLength(1);
    await retry();
    expect(
      (await sessions.load(sessionId)).filter((e) => e.type === 'artifact/revision_published'),
    ).toHaveLength(1);
    expect(await artifacts.revisions(reused[0]!.workspaceId, [...ids.values()])).toHaveLength(2);
    await expect(
      repaired.publish({
        workspace: identity,
        sandbox,
        operationId,
        source: { ...source, checkpoint: 'send_message' },
        files: [
          { path: 'z.txt', version: hashes['z.txt'] },
          { path: 'a.txt', version: hashes['a.txt'] },
        ],
      }),
    ).rejects.toMatchObject({ code: 'ARTIFACT_PUBLICATION_CONFLICT' });
    await expect(
      repaired.publish({
        workspace: identity,
        sandbox,
        operationId,
        source,
        files: [
          { path: 'z.txt', version: '0'.repeat(64) },
          { path: 'a.txt', version: hashes['a.txt'] },
        ],
      }),
    ).rejects.toMatchObject({ code: 'ARTIFACT_VERSION_CONFLICT' });
  });

  it('rechecks delivery pins and retries purge when byte deletion fails', async () => {
    const root = await temporary();
    await writeFile(path.join(root, 'report.txt'), 'report');
    const blobs = new LocalBlobStore(await temporary());
    const workspaces = workspaceStore();
    const artifacts = artifactStore();
    const revisions = new WorkspaceRevisionService(workspaces, artifacts, blobs, {
      revisionLimit: 20,
      quotaBytes: 10_000_000,
      maxFileBytes: 1_000_000,
      maxEntries: 1000,
      maxDepth: 20,
      topology: 'single-node',
      scratchConfigured: true,
    });
    const identity = { tenantId: newId(), workspaceUri: root };
    const service = new ArtifactRevisionService(artifacts, workspaces, revisions, blobs, 0);
    const [artifact] = await service.publish({
      workspace: identity,
      sandbox: new LocalSandbox(root),
      operationId: newId(),
      source: { kind: 'publish', checkpoint: 'final_response' },
      files: [{ path: 'report.txt' }],
    });
    await service.delete({
      workspaceId: artifact!.workspaceId,
      lineageId: artifact!.lineageId,
      revisionId: artifact!.id,
      operationId: newId(),
    });
    artifacts.expired = async () => [artifact!];
    const deliveryId = newId();
    await artifacts.pinDeliveries({
      deliveryKind: 'outbox',
      deliveryId,
      revisionIds: [artifact!.id],
    });
    const at = new Date(Date.now() + 1000);
    expect(await service.collectDeleted(at, 10)).toEqual({ purged: 0 });
    expect(
      (await artifacts.revision(artifact!.workspaceId, artifact!.id))?.purgedAt,
    ).toBeUndefined();
    await artifacts.releaseDeliveries('outbox', deliveryId);
    const key = `workspace-revisions/${artifact!.workspaceId}/objects/${artifact!.hash}`;
    const remove = blobs.delete.bind(blobs);
    let failDelete = true;
    blobs.delete = async (uri) => {
      expect(
        (await artifacts.revision(artifact!.workspaceId, artifact!.id))?.purgedAt,
      ).toBeUndefined();
      if (failDelete) {
        failDelete = false;
        throw new Error('injected byte deletion failure');
      }
      await remove(uri);
    };
    await expect(service.collectDeleted(at, 10)).rejects.toThrow('injected byte deletion failure');
    expect(
      (await artifacts.revision(artifact!.workspaceId, artifact!.id))?.purgedAt,
    ).toBeUndefined();
    expect(await blobs.get(key)).not.toBeNull();
    expect(await service.collectDeleted(at, 10)).toEqual({ purged: 1 });
    expect((await artifacts.revision(artifact!.workspaceId, artifact!.id))?.purgedAt).toBe(
      at.toISOString(),
    );
    expect(await blobs.get(key)).toBeNull();
  });
});
