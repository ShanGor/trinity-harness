import { sql, type SQL } from 'drizzle-orm';
import { sessionEvents } from './schema.js';

/** Only a completion-bound assessment for this prompt may change the terminal label. */
export function completedWorkStatus(sessionId: SQL, promptId: SQL): SQL<string> {
  return sql<string>`coalesce((
          select case when o.payload->>'deliveryOnly' = 'true' and jsonb_array_length(coalesce(o.payload->'deliveryIds', '[]'::jsonb)) > 0 and not exists (select 1 from jsonb_array_elements_text(o.payload->'deliveryIds') expected(id) left join private_message_outbox m on m.id::text = expected.id and m.session_id = o.session_id where m.id is null or m.state <> 'accepted') then 'completed' else case o.payload->>'outcome' when 'needs-clarification' then 'needs_input' when 'partial' then 'partial' else 'completed' end end
          from (select payload, seq, session_id from ${sessionEvents}
                where session_id = ${sessionId} and type = 'task/completion' and payload->>'promptId' = ${promptId}
                order by seq desc limit 1) c join ${sessionEvents} o on o.session_id = c.session_id
            and o.type = 'task/outcome' and o.seq < c.seq
            and o.payload->>'promptId' = c.payload->>'promptId'
            and o.payload->>'eventId' = c.payload->>'outcomeId'
          limit 1), 'completed')`;
}
