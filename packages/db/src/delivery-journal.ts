import { deliveryViewSchema, messageSourceSchema } from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import type { Db } from './client.js';
import { PgSessionStore } from './session-store.js';

export async function journalDelivery(
  db: Db,
  row: {
    id: string;
    sessionId: string;
    promptId: string;
    channel: string | null;
    manualSource: unknown;
  },
  state: string,
): Promise<void> {
  if (!row.channel) return; // Historical rows predate replayable delivery receipts.
  await new PgSessionStore(db).append(
    row.sessionId,
    [
      {
        type: 'message/delivery',
        eventId: newId(),
        at: new Date().toISOString(),
        delivery: deliveryViewSchema.parse({
          deliveryId: row.id,
          promptId: row.promptId,
          channel: row.channel,
          kind: row.manualSource ? 'manual' : 'agent',
          ...(row.manualSource
            ? { sourceRole: messageSourceSchema.parse(row.manualSource).role }
            : {}),
          state,
        }),
      },
    ],
    { actor: 'control-worker' },
  );
}
