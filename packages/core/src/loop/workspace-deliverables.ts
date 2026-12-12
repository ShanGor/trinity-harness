import type { SessionEvent } from '@trinity-harness/contracts';
import { workspaceArtifactsSchema } from '@trinity-harness/contracts';
import { isSensitiveFilePath } from '../tools/sensitive-files.js';

export interface WorkspaceDeliverables {
  /** Confirmed declared deliverables; callers enforce the shared four-file limit. */
  artifacts: string[];
  eligible: string[];
  versions: { path: string; version: string }[];
  missing: string[];
  unconfirmed: string[];
}

/** Replay only this prompt's declarations and exact, ordered file-tool pairs. */
export function workspaceDeliverables(
  events: readonly SessionEvent[],
  promptId: string,
  requested?: readonly string[],
): WorkspaceDeliverables {
  const start = events.findIndex(
    (event) => event.type === 'message/user' && event.eventId === promptId,
  );
  if (start < 0)
    return {
      artifacts: [],
      eligible: [],
      versions: [],
      missing: [],
      unconfirmed: [...(requested ?? [])],
    };
  const next = events.findIndex((event, index) => index > start && event.type === 'message/user');
  const turn = events.slice(start + 1, next < 0 ? undefined : next);
  const calls = new Map<string, { name: string; path: string }>();
  const confirmed = new Set<string>();
  const versions = new Map<string, string>();
  for (const event of turn) {
    if (event.type === 'tool/call') {
      const path = (event.args as { path?: unknown } | null)?.path;
      if (
        ['read_file', 'write_file', 'edit_file', 'delete_file'].includes(event.name) &&
        typeof path === 'string' &&
        workspaceArtifactsSchema.safeParse([path]).success &&
        !isSensitiveFilePath(path)
      )
        calls.set(event.callId, { name: event.name, path });
    }
    if (event.type !== 'tool/result') continue;
    const call = calls.get(event.callId);
    if (!call) continue;
    calls.delete(event.callId);
    const value = event.value as { path?: unknown; spilled?: unknown; version?: unknown } | null;
    if (!event.isError && call.name === 'delete_file' && value?.path === call.path) {
      confirmed.delete(call.path);
      versions.delete(call.path);
      continue;
    }
    if (
      !event.isError &&
      call.name !== 'delete_file' &&
      (value?.path === call.path ||
        (call.name === 'read_file' && typeof value?.spilled === 'string'))
    ) {
      confirmed.add(call.path);
      versions.delete(call.path);
      if (typeof value?.version === 'string' && /^[a-f0-9]{64}$/.test(value.version))
        versions.set(call.path, value.version);
    }
  }
  const runtimeOwned = turn.some(
    (event) => event.type === 'turn/start' && event.executionVersion === 3,
  );
  const plan = runtimeOwned
    ? undefined
    : turn.findLast((event) => event.type === 'task/plan' && event.promptId === promptId);
  // Compatibility for existing plans: only exact declared paths with receipts,
  // never prose, citations, directory scans or every file touched in the turn.
  const declared =
    plan?.type === 'task/plan'
      ? (plan.artifacts ?? plan.intent?.deliverables.filter((path) => confirmed.has(path)) ?? [])
      : [];
  const retained = turn.flatMap((event, index) =>
    event.type === 'response/candidate' &&
    event.promptId === promptId &&
    (plan?.type !== 'task/plan' || plan.artifacts === undefined || index > turn.indexOf(plan))
      ? (event.artifacts ?? [])
      : [],
  );
  const candidate = turn.findLast(
    (event) =>
      event.type === 'response/candidate' &&
      event.promptId === promptId &&
      event.artifacts !== undefined,
  );
  const paths = runtimeOwned
    ? [
        ...new Set(
          requested ?? (candidate?.type === 'response/candidate' ? candidate.artifacts : []) ?? [],
        ),
      ]
    : [...new Set([...declared, ...retained, ...(requested ?? [])])];
  return {
    eligible: [...confirmed],
    versions: paths.flatMap((path) =>
      versions.has(path) ? [{ path, version: versions.get(path)! }] : [],
    ),
    artifacts: paths.filter((path) => confirmed.has(path)),
    missing: declared.filter((path) => !confirmed.has(path)),
    unconfirmed: [...new Set(runtimeOwned ? paths : [...retained, ...(requested ?? [])])].filter(
      (path) => !confirmed.has(path),
    ),
  };
}
