import type { EventSink, RunTurnOptions, TurnOutcome } from '@trinity-harness/contracts';
import { CoreAgentLoop, type AgentLoopOptions } from '../loop/agent-loop.js';

/** Explicit fixture for testing replay compatibility with the retired v2 protocol. */
export class LegacyAgentLoop extends CoreAgentLoop {
  constructor(private readonly legacyOptions: AgentLoopOptions) {
    super(legacyOptions);
  }
  override async run(
    sessionId: string,
    prompt: string,
    sink: EventSink,
    options?: RunTurnOptions,
  ): Promise<TurnOutcome> {
    const store = this.legacyOptions.store;
    let events = await store.load(sessionId);
    let promptSeq = options?.promptSeq;
    if (promptSeq === undefined) {
      await store.append(sessionId, [
        {
          eventId: crypto.randomUUID(),
          at: new Date().toISOString(),
          type: 'message/user',
          surfaceOp: 'append',
          content: options?.content ?? [{ kind: 'text', text: prompt }],
        },
      ]);
      events = await store.load(sessionId);
      promptSeq = events.length;
    }
    const promptId = events[promptSeq - 1]!.eventId;
    if (!events.some((event) => event.type === 'turn/start' && event.promptId === promptId))
      await store.append(sessionId, [
        {
          eventId: crypto.randomUUID(),
          at: new Date().toISOString(),
          type: 'turn/start',
          promptId,
          executionVersion: 2,
        },
      ]);
    return super.run(sessionId, prompt, sink, { ...options, promptSeq });
  }
}
