import type {
  WorkChannelBinding,
  WorkClarificationReply,
  WorkClarificationInbox,
} from '@trinity-harness/contracts';

export interface WorkReplyPoller {
  cursorKey: string;
  poll(
    cursor: string,
    signal: AbortSignal,
  ): Promise<{
    cursor: string;
    replies: readonly { binding: WorkChannelBinding; reply: WorkClarificationReply }[];
  }>;
}

export async function pollWorkClarifications(
  inbox: WorkClarificationInbox,
  receiver: WorkReplyPoller,
  now: () => Date,
  signal: AbortSignal,
): Promise<void> {
  const cursor = await inbox.cursor(receiver.cursorKey);
  const batch = await receiver.poll(cursor, signal);
  for (const { binding, reply } of batch.replies) {
    signal.throwIfAborted();
    await inbox.admit(binding, reply, now(), signal);
  }
  signal.throwIfAborted();
  // A failed admission keeps the old cursor. Committed replies dedupe on replay.
  await inbox.advance(receiver.cursorKey, cursor, batch.cursor);
}
