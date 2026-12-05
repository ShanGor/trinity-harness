import {
  sendMessageParametersSchema,
  isPrivateMessageTimeAllowed,
  type PrivateMessageOutbox,
  type PrivateMessageSource,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from '@trinity-harness/contracts';
import { defineTool } from '../tools/define-tool.js';

function sourceOf(ctx: ToolContext): PrivateMessageSource | undefined {
  if (
    !ctx.personalCalendarAllowed ||
    !ctx.tenantId ||
    !ctx.authenticatedActor ||
    !ctx.userPromptId ||
    !ctx.callId
  )
    return;
  return {
    sessionId: ctx.sessionId,
    tenantId: ctx.tenantId,
    userId: ctx.authenticatedActor,
    promptId: ctx.userPromptId,
    callId: ctx.callId,
  };
}

export function createSendMessageTool(outbox: PrivateMessageOutbox): ToolDefinition {
  const effect = { kind: 'mutation', scope: 'control', evidence: 'none' } as const;
  return defineTool({
    name: 'send_message',
    description:
      'Queue a short plain-text message to the owner’s opted-in private Telegram or WeChat chat. Use only on the owner’s request. The owner reviews the exact text before it is queued. Set sendAt to the agreed UTC time only for an explicitly requested follow-up within 23 hours. Use deferApproval only when the owner requests approval later. Deferred messages await an authenticated decision in Work. Queued does not mean delivered.',
    parameters: sendMessageParametersSchema,
    effect,
    prepare: async (message, ctx) => {
      const source = sourceOf(ctx);
      const destination = source ? await outbox.destination(source, message.channel) : undefined;
      return destination ? { effect, privateMessageDestination: destination } : { effect };
    },
    concurrency: 'exclusive',
    assess: async (message, ctx) => {
      if (!isPrivateMessageTimeAllowed(message.sendAt, new Date())) {
        return {
          decision: 'unavailable',
          summary: 'Choose a future follow-up time within 23 hours.',
        };
      }
      if (!ctx.preparation?.privateMessageDestination) {
        return {
          decision: 'unavailable',
          summary: 'The owner has no active private destination on this channel.',
        };
      }
      return {
        decision: 'ask',
        deferredApproval: message.deferApproval,
        summary: `Send this text to your private ${message.channel} chat${message.sendAt ? ` at ${message.sendAt}` : ''}:\n\n${message.text}`,
      };
    },
    execute: async (message, ctx): Promise<ToolResult> => {
      const source = sourceOf(ctx);
      if (!source || !ctx.permissionGranted)
        return { isError: true, value: { code: 'MESSAGE_NOT_AUTHORIZED' } };
      await ctx.contextGuard?.();
      ctx.signal?.throwIfAborted();
      const queued = await outbox.enqueue(source, message);
      return queued
        ? { isError: false, value: queued }
        : { isError: true, value: { code: 'MESSAGE_DESTINATION_UNAVAILABLE' } };
    },
  });
}
