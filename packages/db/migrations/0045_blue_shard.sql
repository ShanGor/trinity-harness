ALTER TABLE "telegram_chat_turns" DROP CONSTRAINT "telegram_chat_turns_prompt_id_unique";--> statement-breakpoint
ALTER TABLE "telegram_chat_turns" DROP CONSTRAINT "telegram_chat_turns_connection_id_update_id_pk";--> statement-breakpoint
ALTER TABLE "telegram_chat_turns" ADD PRIMARY KEY ("prompt_id");--> statement-breakpoint
ALTER TABLE "telegram_chat_turns" ALTER COLUMN "update_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "private_message_outbox" ADD COLUMN "manual_source" jsonb;--> statement-breakpoint
ALTER TABLE "private_message_outbox" ADD COLUMN "channel" text;--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_chat_turns_update" ON "telegram_chat_turns" USING btree ("connection_id","update_id");--> statement-breakpoint
-- Only a recorded system-generated Telegram default is migrated. Matching policy
-- text alone is insufficient; any explicit policy edit preserves the restriction.
WITH repaired AS (
  UPDATE sessions s SET policy = 'workspace-write'
  WHERE s.scope = 'personal' AND s.kind = 'chat'
    AND EXISTS (SELECT 1 FROM telegram_chat_turns t WHERE t.session_id = s.id)
    AND EXISTS (SELECT 1 FROM audit_log a WHERE a.session_id = s.id
      AND a.action = 'session/policy' AND a.user_id = 'system'
      AND a.target = 'telegram-chat-default'
      AND a.detail->'policy' = CASE WHEN left(s.policy, 1) = '{' THEN s.policy::jsonb ELSE NULL END)
    AND NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.session_id = s.id
      AND a.action = 'session/policy'
      AND NOT (a.user_id = 'system' AND a.target = 'telegram-chat-default'))
  RETURNING s.id, s.tenant_id
)
INSERT INTO audit_log (id, created_at, tenant_id, user_id, session_id, action, target, result, detail)
SELECT gen_random_uuid(), now(), tenant_id, 'system', id, 'session/policy',
  'telegram-web-policy-migration', 'ok', '{"policy":"workspace-write","reason":"0045 audited Telegram default separation"}'::jsonb
FROM repaired;

--> statement-breakpoint
-- Retain known channel provenance for pre-upgrade outbox rows; do not guess
-- destinations that have already been revoked or removed.
UPDATE private_message_outbox m SET channel = b.channel
FROM private_message_bindings b
WHERE m.channel IS NULL AND m.destination = b.destination
  AND m.tenant_id = b.tenant_id AND m.user_id = b.user_id;
