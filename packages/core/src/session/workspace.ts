import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { SessionMeta, SessionMetaStore, SandboxPort } from '@trinity-harness/contracts';

/** Allocate automatic session paths beneath the deployment disk (Chat or unselected Work). */
export async function chatWorkspaceDir(
  root: string,
  userId: string,
  sessionId: string,
): Promise<string> {
  if (userId !== 'anonymous') z.uuid().parse(userId);
  z.uuid().parse(sessionId);
  await mkdir(root, { recursive: true });
  let directory = await realpath(root);
  for (const segment of ['sessions', userId, sessionId]) {
    directory = path.join(directory, segment);
    await mkdir(directory, { recursive: true });
    const stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error('Invalid Chat workspace directory');
  }
  return directory;
}

/** Never let a legacy null-workspace Chat inherit the deployment sandbox. */
export async function sessionWorkspaceRoot(
  meta: SessionMeta | null | undefined,
  deploymentRoot: string,
  metas?: SessionMetaStore,
): Promise<string> {
  if (meta?.closedAt) throw new Error('Session closed');
  if (meta?.profile === 'companion') {
    if (meta.workspaceUri !== null || meta.workspaceMode !== 'none')
      throw new Error('Invalid companion workspace');
    return '';
  }
  if (meta?.workspaceUri && (meta.profile || meta.kind !== 'chat')) return meta.workspaceUri;
  if (!meta) return deploymentRoot;
  const directory = await chatWorkspaceDir(deploymentRoot, meta.userId, meta.id);
  if (meta.workspaceUri !== null) {
    if (meta.workspaceUri !== directory) throw new Error('Chat workspace binding mismatch');
    return directory;
  }
  if (!metas?.bindChatWorkspace) throw new Error('Chat workspace binding unavailable');
  const bound = await metas.bindChatWorkspace(meta.id, directory);
  if (bound.workspaceUri !== directory) throw new Error('Chat workspace binding mismatch');
  return directory;
}

/** Keep a writable copy without trusting uploaded names as filesystem paths. */
export async function saveWorkspaceAttachment(
  workspaceRoot: string,
  data: Uint8Array,
  filename = 'attachment',
  sandbox?: SandboxPort,
  attachmentId: string = randomUUID(),
): Promise<string> {
  if (sandbox) {
    if (!sandbox.writeBytes) throw new Error('Guest binary upload unavailable');
    const name = filename.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 120);
    const relative = `uploads/${attachmentId}-${name}`;
    await sandbox.writeBytes(relative, data);
    return relative;
  }
  const directory = path.join(workspaceRoot, 'uploads');
  await mkdir(directory, { recursive: true });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid uploads directory');
  const name = filename.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 120);
  const relative = `uploads/${attachmentId}-${name}`;
  await writeFile(path.join(workspaceRoot, relative), data, { flag: 'wx', mode: 0o600 });
  return relative;
}
