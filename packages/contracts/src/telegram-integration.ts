import type {
  WorkChannelBinding,
  WorkNotificationDeliveryPort,
  WorkNotificationResult,
} from './work-notifications.js';
import type {
  PrivateMessageSender,
  ReplyDocument,
  WorkspaceArtifacts,
  WorkspaceArtifactVersions,
} from './channel-messages.js';
import { z } from 'zod';
import { configurableToolSchema } from './identity.js';
import type { PermissionPolicy } from './approval.js';
export const telegramPreferencesSchema = z
  .object({
    notifications: z.boolean(),
    receiveReplies: z.boolean(),
    allowAgentMessages: z.boolean(),
    allowPublicResearch: z.boolean().optional(),
    enabledTools: z
      .array(configurableToolSchema)
      .max(configurableToolSchema.options.length)
      .transform((tools) => [...new Set(tools)].sort())
      .optional(),
  })
  .strict()
  .refine((value) => !value.receiveReplies || value.notifications, {
    message: 'Clarification replies require Work notifications.',
  });
export type TelegramPreferences = z.infer<typeof telegramPreferencesSchema>;

/** A policy receipt distinguishes live browser consent from the public lookup capability. */
export const TELEGRAM_LIVE_BROWSER = 'telegram.live-browser';

export function telegramToolPolicy(
  preferences: Pick<TelegramPreferences, 'allowPublicResearch' | 'enabledTools'>,
): PermissionPolicy {
  const tools: PermissionPolicy['tools'] = {
    '*': 'denied',
    prompt: 'allowed',
    // Internal plan/evidence bookkeeping has no external effects and must remain
    // available when an owner enables an optional tool that requires a plan.
    task: 'allowed',
    'telegram.channel-origin': 'allowed',
    send_message: 'ask',
  };
  const reversibleWorkspaceChanges = new Set([
    'write_file',
    'edit_file',
    'delete_file',
    'revision',
  ]);
  const ordinaryReads = new Set([
    'research',
    'recall',
    'read_file',
    'read_blob',
    'glob',
    'skill',
    'lsp_hover',
    'lsp_symbols',
    'lsp_diagnostics',
  ]);
  if (preferences.allowPublicResearch) tools.browser = 'allowed';
  for (const name of [...new Set(preferences.enabledTools ?? [])].sort()) {
    // Sending is governed by account/conversation policy and exact effect approval.
    if (name === 'browser') {
      // Browser's typed preflight still governs consequential live actions.
      tools.browser = 'allowed';
      tools[TELEGRAM_LIVE_BROWSER] = 'allowed';
    } else {
      tools[name] =
        ordinaryReads.has(name) || reversibleWorkspaceChanges.has(name) ? 'allowed' : 'ask';
    }
  }
  return {
    onAsk: Object.values(tools).includes('ask') || tools[TELEGRAM_LIVE_BROWSER] ? 'ask' : 'deny',
    tools,
    allowWorkspaceInternalBash: false,
  };
}

export interface TelegramOwner {
  tenantId: string;
  userId: string;
}

export interface TelegramEnrollment extends TelegramOwner {
  id: string;
  botId: string;
  botName: string;
  sealedToken: string;
  pairingHash: string;
  expiresAt: Date;
}

export interface TelegramConnection extends Omit<TelegramEnrollment, 'pairingHash'> {
  chatId: string | null;
  enrolledAt: Date | null;
  agentMessageId: string | null;
  preferences: TelegramPreferences;
}

export type TelegramSettings =
  | { status: 'disconnected' }
  | { status: 'pending'; botName: string; expiresAt: string }
  | { status: 'connected'; botName: string; preferences: TelegramPreferences };

export interface TelegramIntegrationStore {
  get(owner: TelegramOwner, at: Date): Promise<TelegramSettings>;
  begin(enrollment: TelegramEnrollment): Promise<boolean>;
  configure(owner: TelegramOwner, preferences: TelegramPreferences): Promise<boolean>;
  disconnect(owner: TelegramOwner): Promise<void>;
  connectionIds(at: Date): Promise<string[]>;
  withConnection(
    id: string,
    visit: (
      connection: TelegramConnection,
      pair: (hash: string, chatId: string, at: Date) => Promise<void>,
    ) => Promise<void>,
  ): Promise<void>;
}

export interface TelegramDeliveryPorts {
  notifications: {
    tick(
      target: WorkChannelBinding,
      sender: WorkNotificationDeliveryPort,
      at: Date,
      signal: AbortSignal,
    ): Promise<void>;
  };
  outbox: {
    advertise(target: WorkChannelBinding, channel: 'telegram', at: Date): Promise<void>;
    tick(
      target: WorkChannelBinding,
      send: PrivateMessageSender,
      at: Date,
      signal: AbortSignal,
    ): Promise<void>;
  };
}

export const telegramChatInputSchema = z.object({
  updateId: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER - 1),
  messageId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  receivedAt: z.iso.datetime(),
  text: z.string().trim().min(1).max(3100),
});
export type TelegramChatInput = z.infer<typeof telegramChatInputSchema>;

export interface TelegramChatStore {
  admit(connection: TelegramConnection, input: TelegramChatInput, at: Date): Promise<void>;
  claim(
    connection: TelegramConnection,
    at: Date,
  ): Promise<{
    promptId: string;
    messageId: number;
    text: string;
    document?: ReplyDocument;
    artifacts?: WorkspaceArtifacts;
    artifactVersions?: WorkspaceArtifactVersions;
    sessionId: string;
  } | null>;
  isClaimCurrent(connection: TelegramConnection, promptId: string): Promise<boolean>;
  settle(
    promptId: string,
    result: WorkNotificationResult | { status: 'cancelled' },
    at: Date,
  ): Promise<void>;
}
