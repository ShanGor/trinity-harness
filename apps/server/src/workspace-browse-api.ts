import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Identity, SandboxPort, SessionMeta } from '@trinity-harness/contracts';
import {
  readFileResultSchema,
  workspaceDirectorySchema,
  workspacePathSchema,
} from '@trinity-harness/contracts';
import { z } from 'zod';

export function registerWorkspaceBrowseRoutes(
  app: FastifyInstance,
  {
    sessionIdOf,
    authorizeSession,
    workspaceRootFor,
    workspaceSandbox,
  }: {
    sessionIdOf: (req: FastifyRequest, reply: FastifyReply) => Promise<string | null>;
    authorizeSession: (
      sessionId: string,
      identity: Identity | undefined,
      reply: FastifyReply,
    ) => Promise<{ meta: SessionMeta | null } | null>;
    workspaceRootFor: (meta: SessionMeta | null, sessionId: string) => Promise<string>;
    workspaceSandbox?: (sessionId: string, root: string) => SandboxPort;
  },
): void {
  // Human-only workspace reads; no model context or filesystem routing from the client.
  for (const kind of ['directory', 'file'] as const) {
    app.get(`/api/sessions/:sessionId/workspace/${kind}`, async (req, reply) => {
      const sessionId = await sessionIdOf(req, reply);
      if (!sessionId) return;
      const granted = await authorizeSession(sessionId, req.identity, reply);
      if (!granted) return;
      if (granted.meta?.profile === 'companion')
        return reply.code(409).send({ error: 'This conversation has no workspace' });
      const query = z
        .object({ path: workspacePathSchema.default('') })
        .strict()
        .safeParse(req.query);
      if (!query.success || (kind === 'file' && !query.data.path))
        return reply.code(400).send({ error: 'invalid workspace path' });
      if (!workspaceSandbox)
        return reply.code(501).send({ error: 'Workspace browsing is not configured' });
      const controller = new AbortController();
      const abort = (): void => controller.abort();
      req.raw.once('aborted', abort);
      reply.raw.once('close', abort);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
      try {
        const root = await workspaceRootFor(granted.meta, sessionId);
        const raw = workspaceSandbox(sessionId, root);
        const sandbox = raw.withSignal?.(signal) ?? raw;
        let result: unknown;
        if (kind === 'directory') {
          if (!sandbox.listDirectory)
            return reply
              .code(501)
              .send({ error: 'Workspace browsing requires an updated runtime' });
          result = workspaceDirectorySchema.parse(
            await sandbox.listDirectory(query.data.path, signal),
          );
        } else {
          result = readFileResultSchema.parse(
            sandbox.previewFile
              ? await sandbox.previewFile(query.data.path, signal)
              : await sandbox.readFile(query.data.path, {
                  maxBytes: 64 * 1024,
                  limit: 2000,
                  signal,
                }),
          );
        }
        if (!(await authorizeSession(sessionId, req.identity, reply))) return;
        return reply
          .header('cache-control', 'private, no-store')
          .header('x-content-type-options', 'nosniff')
          .send(result);
      } catch {
        return reply.code(503).send({
          error:
            'Workspace entry unavailable. The runtime may need updating, or the entry may have changed.',
        });
      } finally {
        req.raw.removeListener('aborted', abort);
        reply.raw.removeListener('close', abort);
      }
    });
  }
}
