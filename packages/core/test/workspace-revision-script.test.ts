import { createHash } from 'node:crypto';
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  guestOperationSchema,
  guestValueSchema,
  workspaceManifestSchema,
  type SandboxPort,
  type WorkspaceManifest,
  type WorkspaceRevisionRequest,
  type WorkspaceRevisionResult,
} from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import { LocalSandbox } from '../src/sandbox/local-sandbox.js';
import { RemoteSandbox } from '../src/sandbox/remote-sandbox.js';

type Driver = 'local' | 'remote';
type CommitRequest = Extract<WorkspaceRevisionRequest, { operation: 'commit' }>;
type CommitOptions = Partial<
  Pick<
    CommitRequest,
    | 'parentRevisionId'
    | 'parentManifestHash'
    | 'quotaBytes'
    | 'maxFileBytes'
    | 'maxEntries'
    | 'maxDepth'
  >
>;
type Committed = Extract<WorkspaceRevisionResult, { kind: 'committed' }>;
type Inspection = Extract<WorkspaceRevisionResult, { kind: 'inspection' }>;

const roots: string[] = [];
const drivers: Driver[] = ['local', 'remote'];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function testSandbox(driver: Driver): Promise<{
  root: string;
  local: LocalSandbox;
  sandbox: SandboxPort;
}> {
  const root = await mkdtemp(path.join(tmpdir(), 'workspace-revision-script-'));
  roots.push(root);
  const local = new LocalSandbox(root);
  const sandbox: SandboxPort =
    driver === 'local'
      ? local
      : new RemoteSandbox(
          {
            call: async (_session, input, signal) => {
              const operation = guestOperationSchema.parse(input);
              if (operation.kind === 'writeBytes') {
                await local.writeBytes(operation.path, Buffer.from(operation.data, 'base64'));
                return { kind: 'ok' };
              }
              if (operation.kind === 'remove') {
                await local.removeFile(operation.path);
                return { kind: 'ok' };
              }
              if (operation.kind !== 'exec' || !operation.args)
                throw new Error('Expected fixed argv script');
              return guestValueSchema.parse({
                kind: 'exec',
                ...(await local.execArgv(operation.command, operation.args, {
                  ...operation.options,
                  signal,
                  maxOutputBytes: operation.maxOutputBytes,
                })),
              });
            },
          },
          newId(),
        );
  return { root, local, sandbox };
}

async function commitRaw(
  sandbox: SandboxPort,
  workspaceId: string,
  revisionId: string,
  sequence: number,
  options: CommitOptions = {},
): Promise<WorkspaceRevisionResult> {
  return sandbox.workspaceRevision!({
    operation: 'commit',
    workspaceId,
    revisionId,
    sequence,
    quotaBytes: 1_000_000,
    maxFileBytes: 100_000,
    maxEntries: 100,
    maxDepth: 10,
    ...options,
  });
}

async function commit(
  sandbox: SandboxPort,
  workspaceId: string,
  revisionId: string,
  sequence: number,
  options: CommitOptions = {},
): Promise<Committed> {
  const result = await commitRaw(sandbox, workspaceId, revisionId, sequence, options);
  if (result.kind !== 'committed') throw new Error('Revision commit response mismatch');
  return result;
}

async function readManifest(sandbox: SandboxPort, revisionId: string): Promise<WorkspaceManifest> {
  const result = await sandbox.workspaceRevision!({
    operation: 'read',
    target: 'manifest',
    revisionId,
    offset: 0,
    maxBytes: 1024 * 1024,
  });
  if (result.kind !== 'bytes') throw new Error('Manifest unavailable');
  return workspaceManifestSchema.parse(
    JSON.parse(Buffer.from(result.base64, 'base64').toString('utf8')),
  );
}

async function inspect(sandbox: SandboxPort): Promise<Inspection> {
  const result = await sandbox.workspaceRevision!({ operation: 'inspect' });
  if (result.kind !== 'inspection') throw new Error('Workspace inspection mismatch');
  return result;
}

function digest(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function manifestPath(root: string, sequence: number, revisionId: string): string {
  return path.join(
    root,
    'model-context',
    'workspace-revisions',
    'turns',
    `${sequence}-${revisionId}`,
    'manifest.json',
  );
}

it.each(drivers)(
  '%s fixed script captures Bash/deletes/modes and recovers complete trees',
  async (driver) => {
    const { root, local, sandbox } = await testSandbox(driver);
    await mkdir(path.join(root, 'src'));
    await writeFile(path.join(root, 'src', 'run.sh'), 'echo one\n');
    await chmod(path.join(root, 'src', 'run.sh'), 0o755);
    await writeFile(path.join(root, 'binary.dat'), Buffer.from([0, 1, 255]));
    await local.exec("printf 'from bash' > bash.txt");
    await mkdir(path.join(root, 'node_modules'));
    await writeFile(path.join(root, 'node_modules', 'ignored'), 'cache');
    const workspaceId = newId();
    const firstId = newId();
    const first = await commit(sandbox, workspaceId, firstId, 1);
    expect(first).toMatchObject({ kind: 'committed', summary: { added: 3, files: 3 } });
    const manifest = await readManifest(sandbox, firstId);
    expect(Object.keys(manifest.entries).sort()).toEqual(['bash.txt', 'binary.dat', 'src/run.sh']);
    expect(manifest.entries['src/run.sh']?.mode).toBe(0o755);
    const objectPath = path.join(
      root,
      'model-context',
      'workspace-revisions',
      'objects',
      manifest.entries['bash.txt']!.hash,
    );
    expect((await stat(objectPath)).nlink).toBeGreaterThanOrEqual(2);
    await writeFile(path.join(root, 'src', 'run.sh'), 'echo two\n');
    await chmod(path.join(root, 'src', 'run.sh'), 0o644);
    await rm(path.join(root, 'binary.dat'));
    const secondId = newId();
    await commit(sandbox, workspaceId, secondId, 2, {
      parentRevisionId: firstId,
      parentManifestHash: first.manifestHash,
    });
    await sandbox.workspaceRevision!({ operation: 'restore', revisionId: firstId });
    expect(await readFile(path.join(root, 'src', 'run.sh'), 'utf8')).toBe('echo one\n');
    expect((await stat(path.join(root, 'src', 'run.sh'))).mode & 0o777).toBe(0o755);
    expect(await readFile(path.join(root, 'binary.dat'))).toEqual(Buffer.from([0, 1, 255]));
    await chmod(path.join(root, 'src', 'run.sh'), 0o600);
    await sandbox.workspaceRevision!({ operation: 'restore', revisionId: firstId });
    expect((await stat(path.join(root, 'src', 'run.sh'))).mode & 0o777).toBe(0o755);
    await symlink('bash.txt', path.join(root, 'escape'));
    await expect(commitRaw(sandbox, workspaceId, newId(), 3)).rejects.toThrow();
    const turns = await readdir(path.join(root, 'model-context', 'workspace-revisions', 'turns'));
    expect(turns.filter((name) => /^\d+-/.test(name))).toHaveLength(2);
  },
);

it.each(drivers)('%s commit enforces entry, depth and byte quotas', async (driver) => {
  const { root, sandbox } = await testSandbox(driver);
  await mkdir(path.join(root, 'nested'));
  await writeFile(path.join(root, 'nested', 'deep.txt'), '12345678');
  await writeFile(path.join(root, 'root.txt'), '1234');
  const workspaceId = newId();

  await expect(commitRaw(sandbox, workspaceId, newId(), 1, { maxEntries: 1 })).rejects.toThrow(
    /entry quota/,
  );
  await expect(commitRaw(sandbox, workspaceId, newId(), 1, { maxDepth: 1 })).rejects.toThrow(
    /depth/,
  );
  await expect(commitRaw(sandbox, workspaceId, newId(), 1, { quotaBytes: 7 })).rejects.toThrow(
    /quota/,
  );

  const valid = await commit(sandbox, workspaceId, newId(), 1, {
    maxEntries: 3,
    maxDepth: 2,
    quotaBytes: 12,
  });
  expect(valid.summary).toMatchObject({ files: 2, bytes: 12 });
});

it.each(drivers)('%s exclusions apply to directories, not ordinary filenames', async (driver) => {
  const { root, sandbox } = await testSandbox(driver);
  for (const name of ['dist', 'build', 'target', '.git', '.cache']) {
    await writeFile(path.join(root, name), `data:${name}`);
  }
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src', 'coverage'), 'nested coverage data');
  await writeFile(path.join(root, 'src', 'dist'), 'nested dist data');
  await mkdir(path.join(root, 'coverage'));
  await writeFile(path.join(root, 'coverage', 'ignored'), 'cache');
  await mkdir(path.join(root, 'node_modules'));
  await writeFile(path.join(root, 'node_modules', 'ignored'), 'cache');
  const workspaceId = newId();
  const revisionId = newId();
  await commit(sandbox, workspaceId, revisionId, 1);
  const manifest = await readManifest(sandbox, revisionId);
  expect(Object.keys(manifest.entries).sort()).toEqual(
    ['.cache', '.git', 'build', 'dist', 'src/coverage', 'src/dist', 'target'].sort(),
  );

  await writeFile(path.join(root, 'dist'), 'dirty');
  await sandbox.workspaceRevision!({ operation: 'restore', revisionId });
  expect(await readFile(path.join(root, 'dist'), 'utf8')).toBe('data:dist');
  expect(await readFile(path.join(root, 'coverage', 'ignored'), 'utf8')).toBe('cache');
  expect((await inspect(sandbox)).currentMatchesLatest).toBe(true);
});

it.each(drivers)(
  '%s manifests preserve prototype-like own paths across commits',
  async (driver) => {
    const { root, sandbox } = await testSandbox(driver);
    for (const name of ['__proto__', 'constructor', 'toString']) {
      await writeFile(path.join(root, name), `original:${name}`);
    }
    const workspaceId = newId();
    const firstId = newId();
    const first = await commit(sandbox, workspaceId, firstId, 1);
    expect(first.summary).toMatchObject({ added: 3, files: 3 });
    const firstManifest = await readManifest(sandbox, firstId);
    for (const name of ['__proto__', 'constructor', 'toString']) {
      expect(Object.hasOwn(firstManifest.entries, name)).toBe(true);
      expect(firstManifest.entries[name]?.hash).toBe(digest(`original:${name}`));
    }

    await writeFile(path.join(root, 'next.txt'), 'next');
    const secondId = newId();
    const second = await commit(sandbox, workspaceId, secondId, 2, {
      parentRevisionId: firstId,
      parentManifestHash: first.manifestHash,
    });
    expect(second.summary).toMatchObject({ added: 1, modified: 0, deleted: 0, files: 4 });
    const secondManifest = await readManifest(sandbox, secondId);
    expect(secondManifest.entries['__proto__']?.hash).toBe(
      firstManifest.entries['__proto__']?.hash,
    );

    await writeFile(path.join(root, '__proto__'), 'dirty');
    await sandbox.workspaceRevision!({ operation: 'restore', revisionId: secondId });
    expect(await readFile(path.join(root, '__proto__'), 'utf8')).toBe('original:__proto__');
  },
);

it.each(drivers)('%s stale mtimes and legacy entries cannot reuse a stale hash', async (driver) => {
  const { root, sandbox } = await testSandbox(driver);
  const file = path.join(root, 'data.txt');
  const timestamp = new Date(1_700_000_000_000);
  await writeFile(file, 'aa');
  await utimes(file, timestamp, timestamp);
  const workspaceId = newId();
  const firstId = newId();
  const first = await commit(sandbox, workspaceId, firstId, 1);
  const firstEntry = (await readManifest(sandbox, firstId)).entries['data.txt']!;
  expect(typeof firstEntry.ctimeNs).toBe('string');
  expect(typeof firstEntry.dev).toBe('string');
  expect(typeof firstEntry.ino).toBe('string');

  await writeFile(file, 'bb');
  await utimes(file, timestamp, timestamp);
  expect((await stat(file, { bigint: true })).mtimeNs.toString()).toBe(firstEntry.mtimeNs);
  const secondId = newId();
  await commit(sandbox, workspaceId, secondId, 2, {
    parentRevisionId: firstId,
    parentManifestHash: first.manifestHash,
  });
  const secondManifest = await readManifest(sandbox, secondId);
  expect(secondManifest.entries['data.txt']?.hash).toBe(digest('bb'));

  // Simulate an old, externally formatted manifest. It remains readable but cannot use the fast path.
  for (const entry of Object.values(secondManifest.entries)) {
    delete entry.ctimeNs;
    delete entry.dev;
    delete entry.ino;
  }
  const legacyData = Buffer.from(JSON.stringify(secondManifest, null, 2));
  await writeFile(manifestPath(root, 2, secondId), legacyData);
  const legacyHash = digest(legacyData);
  expect((await inspect(sandbox)).latestManifestHash).toBe(legacyHash);

  await writeFile(file, 'cc');
  await utimes(file, timestamp, timestamp);
  const thirdId = newId();
  await commit(sandbox, workspaceId, thirdId, 3, {
    parentRevisionId: secondId,
    parentManifestHash: legacyHash,
  });
  expect((await readManifest(sandbox, thirdId)).entries['data.txt']?.hash).toBe(digest('cc'));
});

it.each(drivers)(
  '%s inspect includes mode-only dirt and validates revision identity',
  async (driver) => {
    const { root, sandbox } = await testSandbox(driver);
    const file = path.join(root, 'mode.txt');
    await writeFile(file, 'same bytes');
    await chmod(file, 0o644);
    const workspaceId = newId();
    const revisionId = newId();
    const committed = await commit(sandbox, workspaceId, revisionId, 1);
    expect(await inspect(sandbox)).toMatchObject({
      latestRevisionId: revisionId,
      latestManifestHash: committed.manifestHash,
      currentMatchesLatest: true,
    });

    await chmod(file, 0o600);
    expect(await inspect(sandbox)).toMatchObject({
      latestRevisionId: revisionId,
      latestManifestHash: committed.manifestHash,
      currentMatchesLatest: false,
    });

    const manifest = await readManifest(sandbox, revisionId);
    manifest.revisionId = newId();
    await writeFile(manifestPath(root, 1, revisionId), JSON.stringify(manifest));
    await expect(inspect(sandbox)).rejects.toThrow(/Invalid revision manifest/);
  },
);

it.each(drivers)('%s restore enforces optional exact target fences', async (driver) => {
  const { root, sandbox } = await testSandbox(driver);
  const file = path.join(root, 'data.txt');
  await writeFile(file, 'committed');
  const workspaceId = newId();
  const revisionId = newId();
  const committed = await commit(sandbox, workspaceId, revisionId, 1);
  await writeFile(file, 'uncommitted');

  const mismatches = [
    { expectedWorkspaceId: newId() },
    { expectedRevisionId: newId() },
    { expectedSequence: 2 },
    { expectedManifestHash: '0'.repeat(64) },
  ];
  for (const expected of mismatches) {
    await expect(
      sandbox.workspaceRevision!({ operation: 'restore', revisionId, ...expected }),
    ).rejects.toThrow(/target mismatch/);
    expect(await readFile(file, 'utf8')).toBe('uncommitted');
  }

  await sandbox.workspaceRevision!({
    operation: 'restore',
    revisionId,
    expectedWorkspaceId: workspaceId,
    expectedRevisionId: revisionId,
    expectedSequence: 1,
    expectedManifestHash: committed.manifestHash,
  });
  expect(await readFile(file, 'utf8')).toBe('committed');
});

it.each(drivers)('%s restore never chmods a same-content external hard link', async (driver) => {
  const { root, sandbox } = await testSandbox(driver);
  const externalRoot = await mkdtemp(path.join(tmpdir(), 'workspace-revision-external-'));
  roots.push(externalRoot);
  const linkedExternal = path.join(externalRoot, 'linked.txt');
  const skippedExternal = path.join(externalRoot, 'skipped.txt');
  const linkedWorkspace = path.join(root, 'linked.txt');
  const skippedWorkspace = path.join(root, 'skipped.txt');
  await writeFile(linkedExternal, 'linked bytes');
  await writeFile(skippedExternal, 'skipped bytes');
  await chmod(linkedExternal, 0o644);
  await chmod(skippedExternal, 0o644);
  await link(linkedExternal, linkedWorkspace);
  await link(skippedExternal, skippedWorkspace);
  const skippedBefore = await stat(skippedExternal, { bigint: true });
  const workspaceId = newId();
  const revisionId = newId();
  await commit(sandbox, workspaceId, revisionId, 1);

  await chmod(linkedWorkspace, 0o640);
  expect((await stat(linkedExternal)).mode & 0o777).toBe(0o640);
  await sandbox.workspaceRevision!({ operation: 'restore', revisionId });

  const linkedExternalAfter = await stat(linkedExternal, { bigint: true });
  const linkedWorkspaceAfter = await stat(linkedWorkspace, { bigint: true });
  expect(linkedExternalAfter.mode & 0o777n).toBe(0o640n);
  expect(linkedWorkspaceAfter.mode & 0o777n).toBe(0o644n);
  expect(
    linkedWorkspaceAfter.dev !== linkedExternalAfter.dev ||
      linkedWorkspaceAfter.ino !== linkedExternalAfter.ino,
  ).toBe(true);
  expect(await readFile(linkedExternal, 'utf8')).toBe('linked bytes');

  const skippedAfter = await stat(skippedWorkspace, { bigint: true });
  expect(skippedAfter.dev).toBe(skippedBefore.dev);
  expect(skippedAfter.ino).toBe(skippedBefore.ino);
  expect(skippedAfter.mode & 0o777n).toBe(0o644n);
  expect(skippedAfter.nlink).toBeGreaterThanOrEqual(2n);
});
