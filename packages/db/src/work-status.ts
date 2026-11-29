import { sql, type SQL } from 'drizzle-orm';
import { sessionEvents } from './schema.js';

/** Only a completion-bound assessment for this prompt may change the terminal label. */
export function completedWorkStatus(sessionId: SQL, promptId: SQL): SQL<string> {
  return sql<string>`coalesce((
          select case o.payload->>'outcome' when 'needs-clarification' then 'needs_input' when 'partial' then 'partial' else 'completed' end
          from (select payload, seq, session_id from ${sessionEvents}
                where session_id = ${sessionId} and type = 'task/completion' and payload->>'promptId' = ${promptId}
                order by seq desc limit 1) c join ${sessionEvents} o on o.session_id = c.session_id
            and o.type = 'task/outcome' and o.seq < c.seq
            and o.payload->>'promptId' = c.payload->>'promptId'
            and o.payload->>'eventId' = c.payload->>'outcomeId'
          limit 1), 'completed')`;
}
