import type { SessionEvent, TaskContract } from '@trinity-harness/contracts';
import { workspaceDeliverables } from './workspace-deliverables.js';

/** Bounded deterministic projection. Original request text stays in its source events. */
export function taskContract(events: readonly SessionEvent[], promptId: string): TaskContract {
  const start = events.findIndex(
    (event) => event.type === 'message/user' && event.eventId === promptId,
  );
  if (start < 0) throw new Error('Task request is missing');
  const next = events.findIndex((event, index) => index > start && event.type === 'message/user');
  const turn = events.slice(start + 1, next < 0 ? undefined : next);
  const calls = new Set<string>();
  const receipts: TaskContract['receipts'] = [];
  const requests = [promptId];
  const deliveries = new Map<string, string>();
  let execution: TaskContract['execution'] = 'active';
  let unresolved: string[] = [];
  let outcome: Extract<SessionEvent, { type: 'task/outcome' }> | undefined;
  let selected: string[] | undefined;
  for (const [index, event] of turn.entries()) {
    if (event.type === 'steering/applied') requests.push(...event.inputIds);
    if (event.type === 'tool/call') calls.add(event.callId);
    if (event.type === 'tool/result' && calls.delete(event.callId))
      receipts.push({
        callId: event.callId,
        resultSeq: start + index + 2,
        success: !event.isError,
      });
    if (event.type === 'task/outcome' && event.promptId === promptId) {
      outcome = event;
      unresolved = event.unresolved;
    }
    if (event.type === 'message/assistant' && event.phase === 'final')
      selected = event.artifacts ?? [];

    if (event.type === 'turn/end' && event.promptId === promptId)
      execution =
        event.reason === 'completed'
          ? 'completed'
          : event.reason === 'aborted'
            ? 'aborted'
            : 'error';
  }
  for (const event of events)
    if (event.type === 'message/delivery' && event.delivery.promptId === promptId)
      deliveries.set(event.delivery.deliveryId, event.delivery.state);
  if (
    outcome?.deliveryOnly &&
    outcome.deliveryIds?.length &&
    outcome.deliveryIds.every((id) => deliveries.get(id) === 'accepted')
  )
    unresolved = [];
  const files = workspaceDeliverables(events, promptId);
  return {
    promptId,
    requestEventIds: [...new Set(requests)],
    execution,
    receipts: receipts.slice(-32),
    eligibleArtifacts: files.eligible.slice(-32),
    selectedArtifacts: selected ?? files.artifacts,
    unresolved: unresolved.slice(0, 32),
    deliveries: [...deliveries].slice(-32).map(([deliveryId, state]) => ({ deliveryId, state })),
  };
}
