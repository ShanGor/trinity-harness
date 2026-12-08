ALTER TABLE "sessions" ADD COLUMN "permission_revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "telegram_connections" ADD COLUMN "permission_revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "permission_revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Fencing is monotonic: restoring a previous value must not revive a stale grant.
CREATE FUNCTION advance_permission_revision() RETURNS trigger AS $$
BEGIN
  NEW.permission_revision := OLD.permission_revision + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER users_permission_revision BEFORE UPDATE ON users
FOR EACH ROW WHEN (
  (NEW.tool_preferences, NEW.disabled, NEW.role, NEW.credential_version)
  IS DISTINCT FROM
  (OLD.tool_preferences, OLD.disabled, OLD.role, OLD.credential_version)
) EXECUTE FUNCTION advance_permission_revision();
--> statement-breakpoint
CREATE TRIGGER sessions_permission_revision BEFORE UPDATE ON sessions
FOR EACH ROW WHEN (
  (NEW.policy, NEW.closed_at, NEW.user_id, NEW.tenant_id, NEW.scope)
  IS DISTINCT FROM
  (OLD.policy, OLD.closed_at, OLD.user_id, OLD.tenant_id, OLD.scope)
) EXECUTE FUNCTION advance_permission_revision();
--> statement-breakpoint
CREATE TRIGGER telegram_permission_revision BEFORE UPDATE ON telegram_connections
FOR EACH ROW WHEN (
  (NEW.enabled_tools, NEW.allow_public_research, NEW.allow_agent_messages, NEW.chat_id, NEW.enrolled_at)
  IS DISTINCT FROM
  (OLD.enabled_tools, OLD.allow_public_research, OLD.allow_agent_messages, OLD.chat_id, OLD.enrolled_at)
) EXECUTE FUNCTION advance_permission_revision();
