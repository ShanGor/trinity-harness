import { and, eq, gte } from 'drizzle-orm';
import {
  calendarPreferencesSchema,
  defaultCalendarPreferences,
  privateChannelSchema,
  type PrivateMessageOutbox,
  type MessagingOwner,
} from '@trinity-harness/contracts';
import type { Db } from './client.js';
import { personalCalendarPreferences, privateMessageBindings as bindings } from './schema.js';

/** Exactly one applicable current destination; a missing configured default never selects another channel. */
export async function privateMessageDestination(
  db: Pick<Db, 'select'>,
  scope: Pick<MessagingOwner, 'userId' | 'tenantId'>,
): ReturnType<PrivateMessageOutbox['destination']> {
  const [configuration] = await db
    .select({ prefs: personalCalendarPreferences.preferences })
    .from(personalCalendarPreferences)
    .where(
      and(
        eq(personalCalendarPreferences.tenantId, scope.tenantId),
        eq(personalCalendarPreferences.userId, scope.userId),
      ),
    );
  const channel = calendarPreferencesSchema.parse(
    configuration?.prefs ?? defaultCalendarPreferences,
  ).privateMessageChannel;
  const live = await db
    .select({
      destination: bindings.destination,
      channel: bindings.channel,
      acceptsArtifacts: bindings.acceptsArtifacts,
    })
    .from(bindings)
    .where(
      and(
        eq(bindings.tenantId, scope.tenantId),
        eq(bindings.userId, scope.userId),
        channel ? eq(bindings.channel, channel) : undefined,
        gte(bindings.expiresAt, new Date().toISOString()),
      ),
    )
    .limit(2);
  const selected = live.length === 1 ? live[0] : undefined;
  return selected
    ? {
        destination: selected.destination,
        channel: privateChannelSchema.parse(selected.channel),
        ...(selected.acceptsArtifacts ? { acceptsArtifacts: true } : {}),
      }
    : undefined;
}
