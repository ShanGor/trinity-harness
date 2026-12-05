import { telegramPreferencesSchema } from '@trinity-harness/contracts';
export { telegramPreferencesSchema, type TelegramPreferences } from '@trinity-harness/contracts';
import { z } from 'zod';

export const telegramTokenSchema = z.string().regex(/^[1-9]\d{0,15}:[A-Za-z0-9_-]{30,100}$/);
export const telegramBotNameSchema = z.string().regex(/^[A-Za-z0-9_]{5,32}$/);
export const telegramSettingsSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('disconnected') }),
  z.object({
    status: z.literal('pending'),
    botName: telegramBotNameSchema,
    expiresAt: z.iso.datetime(),
  }),
  z.object({
    status: z.literal('connected'),
    botName: telegramBotNameSchema,
    preferences: telegramPreferencesSchema,
    publicResearchAvailable: z.boolean().optional(),
  }),
]);
export type TelegramSettings = z.infer<typeof telegramSettingsSchema>;

export const telegramPairingSchema = z.object({
  botName: telegramBotNameSchema,
  expiresAt: z.iso.datetime(),
  code: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
});
export type TelegramPairing = z.infer<typeof telegramPairingSchema>;
