import { createHash } from 'node:crypto';
import type {
  LlmCredentialPort,
  TelegramIntegrationStore,
  WorkClarificationInbox,
  TelegramDeliveryPorts,
  TelegramChatStore,
  ReadPrivateMessageArtifacts,
} from '@trinity-harness/contracts';
import { telegramWorkChannel } from './telegram-work-notifications.js';
import { pollWorkClarifications } from './work-clarification-runner.js';

export async function reconcileTelegramIntegrations(
  deps: TelegramDeliveryPorts & {
    store: TelegramIntegrationStore;
    credentials: LlmCredentialPort;
    inbox: WorkClarificationInbox;
    chat: TelegramChatStore;
    readArtifacts?: ReadPrivateMessageArtifacts | undefined;
    origin?: string | undefined;
    reservedBot?: string | undefined;
    reservedOwners: ReadonlySet<string>;
    request?: typeof fetch;
  },
  at: Date,
  signal: AbortSignal,
): Promise<void> {
  const connections = await deps.store.connectionIds(at);
  let failed = false;
  for (let offset = 0; offset < connections.length; offset += 3) {
    signal.throwIfAborted();
    const results = await Promise.allSettled(
      connections.slice(offset, offset + 3).map((id) => {
        let cursorUpdate: { key: string; previous: string; next: string } | undefined;
        return deps.store
          .withConnection(id, async (current, pair) => {
            if (
              current.botId === deps.reservedBot ||
              deps.reservedOwners.has(`${current.tenantId}/${current.userId}`)
            )
              return;
            if (!current.chatId && current.expiresAt <= new Date()) return;
            const token = await deps.credentials.open(
              current.tenantId,
              `telegram:${current.userId}`,
              id,
              current.sealedToken,
            );
            const channel = telegramWorkChannel(
              {
                TELEGRAM_WORK_BOT_TOKEN: token,
                TELEGRAM_WORK_TARGETS: JSON.stringify([
                  {
                    tenantId: current.tenantId,
                    userId: current.userId,
                    chatId: current.chatId ?? '1',
                    enrolledAt: (current.enrolledAt ?? at).toISOString(),
                    receiveReplies: current.preferences.receiveReplies,
                    allowAgentMessages: current.preferences.allowAgentMessages,
                  },
                ]),
                TELEGRAM_WORK_PUBLIC_ORIGIN: deps.origin,
              },
              deps.request,
              {
                chat: current.chatId
                  ? {
                      chatId: current.chatId,
                      admit: (input) => deps.chat.admit(current, input, new Date()),
                    }
                  : undefined,
                pair: current.chatId
                  ? undefined
                  : async (code, chatId) => {
                      await pair(
                        createHash('sha256').update(code).digest('hex'),
                        chatId,
                        new Date(),
                      );
                    },
              },
            );
            if (!current.chatId) {
              if (!channel.poller) return;
              const key = channel.poller.cursorKey;
              const previous = await deps.inbox.cursor(key);
              const batch = await channel.poller.poll(previous, signal);
              cursorUpdate = { key, previous, next: batch.cursor };
              return;
            }
            const destination = channel.destinations[0];
            if (!destination) return;
            const { target, sender, agentMessages } = destination;
            if (current.preferences.notifications)
              await deps.notifications.tick(
                {
                  ...target,
                  ...(current.agentMessageId
                    ? { agentMessageDestination: current.agentMessageId }
                    : {}),
                },
                sender,
                at,
                signal,
              );
            if (agentMessages && current.agentMessageId) {
              const messageTarget = { ...target, destination: current.agentMessageId };
              await deps.outbox.advertise(messageTarget, 'telegram', at);
              await deps.outbox.tick(messageTarget, agentMessages.send, new Date(), signal);
            }
            if (channel.replyToChat) {
              const claimed = await deps.chat.claim(current, new Date());
              if (claimed) {
                const paths = claimed.artifacts ?? [];
                const files = paths.length
                  ? await deps
                      .readArtifacts?.(
                        {
                          sessionId: claimed.sessionId,
                          ...(claimed.artifactVersions
                            ? { artifactVersions: claimed.artifactVersions }
                            : {}),
                          tenantId: current.tenantId,
                          userId: current.userId,
                        },
                        paths,
                        signal,
                      )
                      .catch(() => undefined)
                  : [];
                const result = !(await deps.chat.isClaimCurrent(current, claimed.promptId))
                  ? { status: 'cancelled' as const }
                  : signal.aborted || files?.length !== paths.length
                    ? { status: 'failed' as const }
                    : await channel.replyToChat(
                        claimed.text,
                        claimed.messageId,
                        signal,
                        claimed.document,
                        files,
                      );
                await deps.chat.settle(claimed.promptId, result, new Date());
              }
            }
            if (channel.poller)
              await pollWorkClarifications(deps.inbox, channel.poller, () => new Date(), signal);
          })
          .then(async () => {
            if (cursorUpdate) {
              await deps.inbox.advance(cursorUpdate.key, cursorUpdate.previous, cursorUpdate.next);
            }
          });
      }),
    );
    failed ||= results.some((result) => result.status === 'rejected');
  }
  if (failed) throw new Error('Telegram integration reconciliation unavailable');
}
