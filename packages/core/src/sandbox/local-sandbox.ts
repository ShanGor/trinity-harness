import { randomUUID } from 'node:crypto';
import { workspaceArchiveScript } from './workspace-archive-script.js';
import { workspaceDocumentScript } from './workspace-document-script.js';
import { workspaceRevisionScript } from './workspace-revision-script.js';
import { workspaceDeleteScript } from './workspace-delete-script.js';
import {
  workspaceRevisionRequestSchema,
  workspaceRevisionResultSchema,
  type WorkspaceRevisionRequest,
  type WorkspaceRevisionResult,
  workspaceDocumentRequestSchema,
  workspaceDocumentSchema,
  type WorkspaceDocumentRequest,
  type WorkspaceDocument,
} from '@trinity-harness/contracts';
import { createHash } from 'node:crypto';
import { readTextFilePage } from './text-file-page.js';
import { spawn } from 'node:child_process';
import { glob as fsGlob } from 'node:fs/promises';
import {
  mkdir,
  lstat,
  readFile,
  open,
  unlink,
  stat,
  realpath,
  opendir,
  rename,
} from 'node:fs/promises';
import {
  constants,
  mkdirSync,
  readdirSync,
  lstatSync,
  unlinkSync,
  openSync,
  closeSync,
} from 'node:fs';
import path from 'node:path';

import type {
  ArgvExecOptions,
  BoundedExecResult,
  EditFileResult,
  ExecOptions,
  ExecResult,
  LongRunningProcess,
  OpenProcessOptions,
  ReadFileResult,
  ReadFileOptions,
  SandboxPort,
  WorkspaceDirectory,
} from '@trinity-harness/contracts';

import { workspacePathSchema } from '@trinity-harness/contracts';

/** Independent ceiling for binary transfers and full-file editing; text reads stream pages. */
const STAT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_EXEC_TIMEOUT_MS = 60_000;
const MAX_BUFFER = 10 * 1024 * 1024;

/**
 * M5 hardening (docs/design.md §12.3): `minimal` (DEFAULT) scrubs the env of
 * every spawned shell/process so server-side secrets (model API keys,
 * TOKEN_SECRET, DATABASE_URL, …) can never leak into tool-executed children
 * (AGENTS.md §5). `inherit` is the legacy full-passthrough mode for local
 * convenience only — never used in composed deployments.
 */
export type SandboxEnvMode = 'minimal' | 'inherit';

export interface LocalSandboxOptions {
  envMode?: SandboxEnvMode | undefined;
  /** Operator-owned per-session root outside the workspace. */
  scratchRoot?: string | undefined;
  scratchQuotaBytes?: number | undefined;
}

/**
 * Local development sandbox (docs/design.md §12.3, M1): filesystem rooted at
 * the workspace directory, commands via `bash -c`. This class is the ONLY
 * place in the repo allowed to spawn processes or touch the FS outside tests.
 */
export class LocalSandbox implements SandboxPort {
  private readonly envMode: SandboxEnvMode;
  private readonly scratchRoot?: string;
  private readonly scratchQuotaBytes: number;

  constructor(
    private readonly workspaceRoot: string,
    opts?: LocalSandboxOptions,
  ) {
    this.envMode = opts?.envMode ?? 'minimal';
    this.scratchRoot = opts?.scratchRoot ? path.resolve(opts.scratchRoot) : undefined;
    this.scratchQuotaBytes = opts?.scratchQuotaBytes ?? 1024 * 1024 * 1024;
    if (this.scratchRoot) {
      const workspace = path.resolve(workspaceRoot);
      const insideWorkspace = path.relative(workspace, this.scratchRoot);
      const containsWorkspace = path.relative(this.scratchRoot, workspace);
      if (
        insideWorkspace === '' ||
        containsWorkspace === '' ||
        (!insideWorkspace.startsWith('..' + path.sep) &&
          insideWorkspace !== '..' &&
          !path.isAbsolute(insideWorkspace)) ||
        (!containsWorkspace.startsWith('..' + path.sep) &&
          containsWorkspace !== '..' &&
          !path.isAbsolute(containsWorkspace))
      )
        throw new Error('Scratch and workspace roots must be disjoint');
      mkdirSync(this.scratchRoot, { recursive: true, mode: 0o700 });
    }
  }

  /**
   * The environment handed to spawned children. `minimal` keeps only
   * operational variables (PATH so bash/python/node resolve, HOME/LANG/TZ/
   * TMPDIR for language servers); everything else — in particular all
   * secrets — stays server-side.
   */
  private childEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
    const fixed: NodeJS.ProcessEnv = {
      TRINITY_WORKSPACE: this.workspaceRoot,
      ...(this.scratchRoot ? { TRINITY_SCRATCH_DIR: this.scratchRoot } : {}),
    };
    if (this.envMode === 'inherit') {
      return { ...process.env, ...extra, ...fixed };
    }
    const minimal: NodeJS.ProcessEnv = {};
    for (const key of [
      'PATH',
      'HOME',
      'LANG',
      'LC_ALL',
      'TZ',
      'TMPDIR',
      'USER',
      'SHELL',
      'XDG_RUNTIME_DIR',
    ]) {
      const value = process.env[key];
      if (value !== undefined) minimal[key] = value;
    }
    return { ...minimal, ...extra, ...fixed };
  }

  private maintainScratch(): void {
    if (!this.scratchRoot) return;
    const root = openSync(
      this.scratchRoot,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    const at = (fd: number): string => `/proc/self/fd/${fd}`;
    const files: { path: string; size: number; mtime: number }[] = [];
    let visited = 0;
    let total = 0;
    let truncated = false;
    const missing = (error: unknown): boolean =>
      error instanceof Error && 'code' in error && error.code === 'ENOENT';
    const parentFor = (relative: string): number => {
      let current = root;
      const parts = relative.split('/');
      for (const part of parts.slice(0, -1)) {
        const next = openSync(
          `${at(current)}/${part}`,
          constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
        );
        if (current !== root) closeSync(current);
        current = next;
      }
      return current;
    };
    const walk = (fd: number, prefix: string): void => {
      if (truncated) return;
      for (const entry of readdirSync(at(fd), { withFileTypes: true })) {
        if (++visited > 100_000) {
          truncated = true;
          return;
        }
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        const target = `${at(fd)}/${entry.name}`;
        let info;
        try {
          info = lstatSync(target);
        } catch (error) {
          if (missing(error)) continue;
          throw error;
        }
        if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) {
          try {
            unlinkSync(target);
          } catch (error) {
            if (!missing(error)) throw error;
          }
          continue;
        }
        if (info.isDirectory()) {
          const child = openSync(
            target,
            constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
          );
          try {
            walk(child, relative);
          } finally {
            closeSync(child);
          }
          continue;
        }
        total += info.size;
        files.push({ path: relative, size: info.size, mtime: info.mtimeMs });
      }
    };
    try {
      walk(root, '');
      files.sort((a, b) => a.mtime - b.mtime || a.path.localeCompare(b.path));
      let removals = 0;
      for (const file of files) {
        if (total <= this.scratchQuotaBytes && (!truncated || removals >= 1000)) break;
        const parent = parentFor(file.path);
        try {
          unlinkSync(`${at(parent)}/${file.path.split('/').at(-1)}`);
          total -= file.size;
          removals += 1;
        } catch (error) {
          if (!missing(error)) throw error;
        } finally {
          if (parent !== root) closeSync(parent);
        }
      }
    } finally {
      closeSync(root);
    }
  }

  /** Resolves a workspace-relative path and refuses escapes. */
  resolve(relativePath: string): string {
    const abs = path.resolve(this.workspaceRoot, relativePath);
    if (abs !== this.workspaceRoot && !abs.startsWith(this.workspaceRoot + path.sep)) {
      throw new Error(`path escapes workspace: ${relativePath}`);
    }
    return abs;
  }

  private assertPublicPath(relativePath: string): void {
    if (relativePath.split(/[\\/]/).some((part) => part === 'model-context'))
      throw new Error('Private model-context storage is unavailable');
  }

  async exec(command: string, opts?: ExecOptions): Promise<ExecResult> {
    const { stdout, stderr, exitCode } = await this.runProcess(
      'bash',
      ['-c', command],
      opts,
      MAX_BUFFER,
    );
    return { stdout, stderr, exitCode };
  }

  async execArgv(
    command: string,
    args: string[],
    opts: ArgvExecOptions,
  ): Promise<BoundedExecResult> {
    if (
      !Number.isSafeInteger(opts.maxOutputBytes) ||
      opts.maxOutputBytes < 1 ||
      opts.maxOutputBytes > MAX_BUFFER
    )
      throw new Error('invalid process output limit');
    const result = await this.runProcess(command, args, opts, opts.maxOutputBytes);
    const truncate = (value: string, bytes: number): string => {
      const points = Array.from(value);
      let low = 0,
        high = points.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (Buffer.byteLength(points.slice(0, mid).join('')) <= bytes) low = mid;
        else high = mid - 1;
      }
      return points.slice(0, low).join('');
    };
    const stdout = truncate(result.stdout, opts.maxOutputBytes);
    const stderr = truncate(result.stderr, opts.maxOutputBytes - Buffer.byteLength(stdout));
    return { ...result, stdout, stderr };
  }

  private async runProcess(
    command: string,
    args: string[],
    opts: ExecOptions | undefined,
    maxBytes: number,
  ): Promise<BoundedExecResult> {
    this.maintainScratch();
    const cwd = opts?.cwd ? this.resolve(opts.cwd) : this.workspaceRoot;
    const signals = [
      AbortSignal.timeout(opts?.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS),
      ...(opts?.signal ? [opts.signal] : []),
    ];
    const signal = signals.length === 1 ? signals[0]! : AbortSignal.any(signals);
    return new Promise<BoundedExecResult>((resolvePromise) => {
      const child = spawn(command, args, {
        cwd,
        env: this.childEnv(opts?.env),
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let bytes = 0;
      let outputOverflow = false;
      let failure: string | undefined;
      let settled = false;
      let escalation: AbortSignal | undefined;
      const kill = (kind: NodeJS.Signals): void => {
        if (!child.pid) return;
        try {
          if (process.platform === 'win32') child.kill(kind);
          else process.kill(-child.pid, kind);
        } catch (err) {
          // ESRCH means the command group has already exited.
          if (!(err instanceof Error && 'code' in err && err.code === 'ESRCH')) {
            console.error('[LocalSandbox] command group cancellation failed', err);
          }
        }
      };
      const forceKill = (): void => kill('SIGKILL');
      const onAbort = (): void => {
        kill('SIGTERM');
        escalation = AbortSignal.timeout(1000);
        escalation.addEventListener('abort', forceKill, { once: true });
      };
      const finish = (code: number | null): void => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        escalation?.removeEventListener('abort', forceKill);
        resolvePromise({
          outputOverflow,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr:
            Buffer.concat(stderr).toString('utf8') ||
            failure ||
            (signal.aborted ? 'command cancelled or timed out' : ''),
          exitCode: signal.aborted ? 124 : failure ? 1 : (code ?? 1),
        });
      };
      const capture = (target: Buffer[], chunk: Buffer): void => {
        const remaining = Math.max(maxBytes - bytes, 0);
        target.push(chunk.subarray(0, remaining));
        bytes += chunk.byteLength;
        if (bytes > maxBytes) {
          outputOverflow = true;
          failure = 'command output exceeded the buffer limit';
          kill('SIGKILL');
        }
      };
      child.stdout.on('data', (chunk: Buffer) => capture(stdout, chunk));
      child.stderr.on('data', (chunk: Buffer) => capture(stderr, chunk));
      child.once('error', (err) => {
        failure = err.message;
        finish(1);
      });
      child.once('close', (code) => finish(code));
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  }

  async readFile(relativePath: string, opts?: ReadFileOptions): Promise<ReadFileResult> {
    this.assertPublicPath(relativePath);
    opts?.signal?.throwIfAborted();
    const abs = await this.existingPath(relativePath);
    const handle = await open(
      abs,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const initial = await handle.stat({ bigint: true });
      if (!initial.isFile()) throw new Error('Text reading requires a regular file');
      if (initial.size > BigInt(Number.MAX_SAFE_INTEGER))
        throw new Error('File exceeds supported byte addressing');
      const versionOf = (info: typeof initial): string =>
        createHash('sha256')
          .update(`${abs}:${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`)
          .digest('hex');
      const version = versionOf(initial);
      return await readTextFilePage(
        {
          size: Number(initial.size),
          version,
          read: async (position, length): Promise<Uint8Array> => {
            const buffer = Buffer.alloc(length);
            const { bytesRead } = await handle.read(buffer, 0, length, position);
            return buffer.subarray(0, bytesRead);
          },
          assertUnchanged: async (): Promise<void> => {
            if (
              versionOf(await handle.stat({ bigint: true })) !== version ||
              versionOf(await stat(abs, { bigint: true })) !== version
            )
              throw new Error(
                'STALE_FILE_CURSOR: file changed during read; read again without cursor',
              );
          },
        },
        opts,
      );
    } finally {
      await handle.close();
    }
  }

  async readBytes(relativePath: string, maxBytes: number): Promise<Uint8Array> {
    this.assertPublicPath(relativePath);
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > STAT_MAX_BYTES)
      throw new Error('invalid binary file limit');
    const file = await open(
      await this.existingPath(relativePath),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > maxBytes) throw new Error('binary file exceeds limit');
      const bytes = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (bytesRead > maxBytes) throw new Error('binary file exceeds limit');
      return bytes.subarray(0, bytesRead);
    } finally {
      await file.close();
    }
  }

  async removeFile(relativePath: string): Promise<void> {
    const result = await this.execArgv(
      'node',
      [
        '--input-type=module',
        '-e',
        workspaceDeleteScript,
        JSON.stringify({ operation: 'delete', path: relativePath }),
      ],
      { maxOutputBytes: 64 * 1024, timeoutMs: 30_000 },
    );
    if (result.exitCode !== 0 || result.outputOverflow)
      throw new Error(result.stderr || 'Workspace file deletion failed');
  }

  async writeBytes(relativePath: string, content: Uint8Array): Promise<void> {
    const abs = this.resolve(relativePath);
    let directory = this.workspaceRoot;
    for (const segment of path
      .relative(this.workspaceRoot, path.dirname(abs))
      .split(path.sep)
      .filter(Boolean)) {
      directory = path.join(directory, segment);
      await mkdir(directory, { mode: 0o700 }).catch((error: unknown) => {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      });
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error('Unsafe binary file directory');
    }
    const handle = await open(
      abs,
      constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await handle.writeFile(content);
    } finally {
      await handle.close();
    }
  }

  async writeFile(relativePath: string, content: string): Promise<void> {
    this.assertPublicPath(relativePath);
    const abs = this.resolve(relativePath);
    let directory = this.workspaceRoot;
    for (const segment of path
      .relative(this.workspaceRoot, path.dirname(abs))
      .split(path.sep)
      .filter(Boolean)) {
      directory = path.join(directory, segment);
      await mkdir(directory, { mode: 0o700 }).catch((error: unknown) => {
        if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      });
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink())
        throw new Error('Unsafe workspace directory');
    }
    let mode = 0o600;
    try {
      const current = await lstat(abs);
      if (!current.isFile() || current.isSymbolicLink()) throw new Error('Unsafe workspace file');
      mode = current.mode & 0o777;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
    const temporary = path.join(path.dirname(abs), `.workspace-write-${randomUUID()}`);
    const handle = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      mode,
    );
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
      await rename(temporary, abs);
    } finally {
      await handle.close();
      await unlink(temporary).catch((error: unknown) => {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      });
    }
  }

  async editFile(relativePath: string, oldText: string, newText: string): Promise<EditFileResult> {
    this.assertPublicPath(relativePath);
    const bytes = await readFile(this.resolve(relativePath));
    if (bytes.byteLength > STAT_MAX_BYTES)
      throw new Error(`file too large to edit (${bytes.byteLength} bytes): ${relativePath}`);
    const content = bytes.toString('utf8');
    const occurrences = content.split(oldText).length - 1;
    if (occurrences === 0) {
      throw new Error(`edit_file: old_text not found in ${relativePath}`);
    }
    if (occurrences > 1) {
      throw new Error(
        `edit_file: old_text matches ${occurrences} locations in ${relativePath}; it must match exactly one`,
      );
    }
    const updated = content.replace(oldText, newText);
    await this.writeFile(relativePath, updated);
    return { content: updated, replacements: 1 };
  }

  /** Resolve existing paths without following any symlink below the workspace root. */
  private async existingPath(relativePath: string): Promise<string> {
    const absolute = this.resolve(relativePath);
    const root = await realpath(this.workspaceRoot);
    let current = root;
    for (const segment of path
      .relative(this.workspaceRoot, absolute)
      .split(path.sep)
      .filter(Boolean)) {
      current = path.join(current, segment);
      if ((await lstat(current)).isSymbolicLink()) throw new Error('Workspace symlink unavailable');
    }
    const canonical = await realpath(current);
    if (canonical !== root && !canonical.startsWith(root + path.sep))
      throw new Error('Path outside workspace');
    return canonical;
  }

  async workspaceRevision(
    request: WorkspaceRevisionRequest,
    signal?: AbortSignal,
  ): Promise<WorkspaceRevisionResult> {
    workspaceRevisionRequestSchema.parse(request);
    const result = await this.execArgv(
      'node',
      [
        '--input-type=module',
        '-e',
        workspaceRevisionScript,
        ...(JSON.stringify(request).match(/[\s\S]{1,4000}/gu) ?? []),
      ],
      { maxOutputBytes: 2 * 1024 * 1024, timeoutMs: 120_000, signal },
    );
    if (result.exitCode !== 0 || result.outputOverflow)
      throw new Error(result.stderr || 'Workspace revision operation failed');
    return workspaceRevisionResultSchema.parse(JSON.parse(result.stdout));
  }

  async workspaceDocument(
    request: WorkspaceDocumentRequest,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocument> {
    workspaceDocumentRequestSchema.parse(request);
    const stagingPath =
      request.operation === 'save'
        ? `model-context/workspace-edits/${randomUUID()}.txt`
        : undefined;
    try {
      if (stagingPath && request.operation === 'save')
        await this.writeBytes(stagingPath, Buffer.from(request.content));
      const payload =
        stagingPath && request.operation === 'save'
          ? { ...request, content: undefined, stagingPath }
          : request;
      const result = await this.execArgv(
        'node',
        [
          '--input-type=module',
          '-e',
          request.operation === 'archive' ? workspaceArchiveScript : workspaceDocumentScript,
          ...(JSON.stringify(payload).match(/[\s\S]{1,4000}/gu) ?? []),
        ],
        { maxOutputBytes: 10 * 1024 * 1024, timeoutMs: 30_000, signal },
      );
      if (result.exitCode !== 0 || result.outputOverflow)
        throw new Error(result.stderr || 'Workspace document unavailable');
      const parsed = workspaceDocumentSchema.parse(JSON.parse(result.stdout));
      if (parsed.isText && parsed.base64 !== undefined) {
        return workspaceDocumentSchema.parse({
          version: parsed.version,
          text: Buffer.from(parsed.base64, 'base64').toString('utf8'),
        });
      }
      return parsed;
    } finally {
      if (stagingPath) await this.removeFile(stagingPath);
    }
  }

  async listDirectory(relativePath: string, signal?: AbortSignal): Promise<WorkspaceDirectory> {
    workspacePathSchema.parse(relativePath);
    signal?.throwIfAborted();
    const directory = await opendir(await this.existingPath(relativePath));
    const entries: WorkspaceDirectory['entries'] = [];
    let truncated = false;
    for await (const entry of directory) {
      signal?.throwIfAborted();
      if (entry.name === 'model-context') continue;
      if (entries.length === 500) {
        truncated = true;
        break;
      }
      entries.push({
        name: entry.name,
        kind: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other',
      });
    }
    entries.sort(
      (a, b) =>
        Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
        a.name.localeCompare(b.name),
    );
    return { entries, truncated };
  }

  async glob(pattern: string): Promise<string[]> {
    // node:fs glob yields an async iterator of workspace-relative paths.
    const matches: string[] = [];
    for await (const match of fsGlob(pattern, { cwd: this.workspaceRoot })) {
      if (!match.split('/').includes('model-context')) matches.push(match);
    }
    return matches;
  }

  /**
   * Long-running stdio process (M4 LSP, docs/design.md §9). stderr is drained
   * to the void (language servers are chatty); the caller consumes stdout as
   * raw byte chunks and does its own framing (LSP Content-Length headers).
   */
  openProcess(command: string, args: string[], opts?: OpenProcessOptions): LongRunningProcess {
    this.maintainScratch();
    if (opts?.processGroup && process.platform === 'win32')
      throw new Error('Browser process groups require POSIX');
    const cwd = opts?.cwd ? this.resolve(opts.cwd) : this.workspaceRoot;
    const child = spawn(command, args, {
      cwd,
      env: this.childEnv(opts?.env),
      stdio: ['pipe', 'pipe', 'ignore'],
      detached: opts?.processGroup === true,
    });
    let exitResolve!: (code: number | null) => void;
    const exited = new Promise<number | null>((resolve) => {
      exitResolve = resolve;
    });
    child.once('exit', (code) => exitResolve(code));
    child.once('error', () => exitResolve(null));
    // Graceful termination first: SIGTERM lets Chrome (and language servers)
    // clean up their own state — Chrome removes its Singleton* profile locks
    // on a graceful exit — while the bounded SIGKILL escalation guarantees a
    // hung child cannot outlive disposal. kill() is idempotent so an abort
    // signal and an explicit dispose cannot double-terminate the group.
    let terminated = false;
    let escalation: AbortSignal | undefined;
    const kill = (): void => {
      if (terminated) return;
      terminated = true;
      const signal = (kind: NodeJS.Signals): void => {
        try {
          if (opts?.processGroup && child.pid) process.kill(-child.pid, kind);
          else child.kill(kind);
        } catch (err) {
          if (!(err instanceof Error && 'code' in err && err.code === 'ESRCH')) throw err;
        }
      };
      signal('SIGTERM');
      if (opts?.processGroup) {
        escalation = AbortSignal.timeout(2000);
        escalation.addEventListener('abort', () => signal('SIGKILL'), { once: true });
      }
    };
    child.once('exit', () => {
      terminated = true;
    });
    opts?.signal?.addEventListener('abort', kill, { once: true });
    child.once('close', () => opts?.signal?.removeEventListener('abort', kill));
    if (opts?.signal?.aborted) kill();
    const stdout = child.stdout;
    return {
      write: (data) => {
        if (!child.killed && child.stdin.writable) {
          child.stdin.write(data);
        }
      },
      chunks: (): AsyncIterable<Uint8Array> =>
        (async function* (): AsyncIterable<Uint8Array> {
          for await (const chunk of stdout) {
            yield chunk as Uint8Array;
          }
        })(),
      kill,
      exited,
    };
  }
}
