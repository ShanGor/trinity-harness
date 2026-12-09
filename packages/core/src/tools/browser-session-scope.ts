import type { BrowserSessionScope, SessionMetaStore, UserStore } from '@trinity-harness/contracts';

/** Guest routing selects the owner's VM; no shared local Chrome owner is involved. */
export async function authorizeGuestBrowserSession(
  sessionId: string,
  metas: Pick<SessionMetaStore, 'get'>,
  users: Pick<UserStore, 'findById'>,
  signal?: AbortSignal,
): Promise<boolean> {
  signal?.throwIfAborted();
  const session = await metas.get(sessionId);
  if (
    !session ||
    (!session.profile && !session.kind) ||
    session.profile === 'companion' ||
    !session.workspaceUri ||
    session.closedAt ||
    session.scope !== 'personal'
  )
    return false;
  const user = await users.findById(session.userId);
  signal?.throwIfAborted();
  return Boolean(
    user &&
    user.id === session.userId &&
    user.tenantId === session.tenantId &&
    !user.disabled &&
    user.role !== 'viewer',
  );
}

/** Main anchors the personal browser; callers retain their own evidence/journals. */
export class PersonalBrowserSessionScope implements BrowserSessionScope {
  constructor(private readonly metas: Pick<SessionMetaStore, 'get' | 'getMain'>) {}

  async resolve(sessionId: string, signal?: AbortSignal): Promise<string | null> {
    signal?.throwIfAborted();
    const source = await this.metas.get(sessionId);
    if (
      !source ||
      (!source.profile && !source.kind) ||
      source.profile === 'companion' ||
      source.closedAt ||
      source.scope === 'team'
    )
      return null;
    const main = await this.metas.getMain?.(source.tenantId, source.userId);
    signal?.throwIfAborted();
    if (
      !main ||
      main.closedAt ||
      main.scope === 'team' ||
      (main.profile ? main.profile === 'companion' : main.kind !== 'chat') ||
      main.sessionRole !== 'main' ||
      main.userId !== source.userId ||
      main.tenantId !== source.tenantId
    )
      return null;
    return main.id;
  }
}
