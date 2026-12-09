import type { ContentBlock, SessionEvent } from './events.js';
import type { AnswerCitation } from './citations.js';
import type {
  ReplyReport,
  WorkspaceArtifacts,
  WorkspaceArtifactVersions,
} from './channel-messages.js';
/** A message on the model-visible surface (projection of the event log). */
export interface Message {
  role: 'user' | 'assistant';
  content: ContentBlock[];
  citationList?: AnswerCitation[];
  report?: ReplyReport;
  artifacts?: WorkspaceArtifacts;
  artifactVersions?: WorkspaceArtifactVersions;
}

/** A removed request or answer excludes that exchange from future model context. */
export function removedPromptIds(events: readonly SessionEvent[]): Set<string> {
  return new Set(
    events.flatMap((event) => (event.type === 'message/removed' ? [event.promptId] : [])),
  );
}

/** Preserve event positions: sequence numbers remain evidence and cancellation identities. */
export function removedTurnIndices(events: readonly SessionEvent[]): Set<number> {
  const prompts = removedPromptIds(events);
  const removed = new Set<number>();
  let promptId: string | undefined;
  events.forEach((event, index) => {
    if (event.type === 'message/user') promptId = event.eventId;
    if (promptId && prompts.has(promptId)) removed.add(index);
  });
  return removed;
}

/** One final answer per prompt; legacy logs infer progress from later tool calls. */
export function turnMessageProjection(events: readonly SessionEvent[]): {
  closed: Set<number>;
  finals: Set<number>;
  progress: Set<number>;
  terminalFallbacks: Map<number, string>;
} {
  const closed = new Set<number>();
  const finals = new Set<number>();
  const progress = new Set<number>();
  const terminalFallbacks = new Map<number, string>();
  const compacted = compactionRanges(events);
  const rolling = events.some((event) => event.type === 'compaction/summary' && event.checkpoint);
  const lastTerminal = events.reduce(
    (last, event, index) => (event.type === 'turn/end' ? index : last),
    -1,
  );
  let start = -1;
  let candidate = -1;
  const close = (end: number, terminal?: Extract<SessionEvent, { type: 'turn/end' }>): void => {
    if (start < 0) return;
    if (!terminal && end > lastTerminal) {
      const pending = new Set<string>();
      for (const event of events.slice(start + 1, end)) {
        if (event.type === 'tool/call') pending.add(event.callId);
        if (event.type === 'tool/result') pending.delete(event.callId);
      }
      // A new prompt can continue an interrupted execution. Keep unknown tool
      // outcomes repairable until that continuation reaches a terminal event.
      if (pending.size) {
        start = -1;
        candidate = -1;
        return;
      }
    }
    for (let j = start + 1; j < end; j++) closed.add(j);
    const event = events[candidate];
    if (
      event?.type === 'message/assistant' &&
      event.content.some((block) => block.kind === 'text' && block.text.trim().length > 0) &&
      (!terminal || terminal.reason === 'completed' || event.phase === 'final')
    )
      finals.add(candidate);
    else if (terminal)
      terminalFallbacks.set(
        end,
        `The previous task ended ${terminal.reason} without a final answer.${terminal.detail ? ` ${terminal.detail}` : ''}`,
      );
    else if (events.slice(start + 1, end).some((item) => item.type === 'tool/call'))
      terminalFallbacks.set(
        end,
        'The previous task was interrupted without a final answer. Tool outcomes may be unknown; inspect current state before retrying side effects.',
      );
    start = -1;
    candidate = -1;
  };
  events.forEach((event, i) => {
    if (
      isCompacted(i + 1, compacted) &&
      !(rolling && (event.type === 'message/user' || event.type === 'turn/end'))
    )
      return;
    if (event.type === 'message/user') {
      close(i);
      start = i;
    }
    if (event.type === 'message/assistant') {
      if (candidate >= 0) progress.add(candidate);
      candidate = event.phase === 'progress' ? -1 : i;
      if (event.phase === 'progress') progress.add(i);
    }
    if (event.type === 'tool/call' && candidate >= 0) {
      progress.add(candidate);
      candidate = -1;
    }
    if (event.type === 'turn/end' && (!event.promptId || events[start]?.eventId === event.promptId))
      close(i, event);
  });
  return { closed, finals, progress, terminalFallbacks };
}

export interface SeqRange {
  from: number;
  to: number;
}

export interface AppendOptions {
  /** Who/what produced the events (e.g. user id, 'agent-worker'). Default 'system'. */
  actor?: string;
  /** Compare under the append lock; reject stale conversation revisions. */
  expectedLastSeq?: number;
}

/**
 * Event-sourced session log (docs/design.md §7).
 * Implementations must guarantee monotonic `(sessionId, seq)` and fsync-like
 * durability semantics for append.
 */
export interface SessionStore {
  append(
    sessionId: string,
    events: readonly SessionEvent[],
    opts?: AppendOptions,
  ): Promise<SeqRange>;
  load(sessionId: string, opts?: { toSeq?: number }): Promise<SessionEvent[]>;
  /**
   * Range replay for SSE resume (docs/design.md §11.3): entries with
   * `afterSeq < seq <= (toSeq ?? latest)`, in seq order, WITH their seqs so
   * callers can emit seq-aligned SSE `id:` fields.
   */
  loadRange(
    sessionId: string,
    opts: { afterSeq: number; toSeq?: number },
  ): Promise<{ seq: number; event: SessionEvent }[]>;
  /** Bounded chronological UI page; execution replay continues to use load/loadRange. */
  loadPage?(
    sessionId: string,
    opts: { beforeSeq?: number; limit: number },
  ): Promise<{
    entries: { seq: number; event: SessionEvent }[];
    nextBefore: number | null;
    lastSeq: number;
  }>;
  projectMessages(sessionId: string): Promise<Message[]>;
  /**
   * M3: best-effort removal of one just-appended event, used ONLY when the
   * permission policy rejects a user prompt before the turn starts (the log
   * must not show a prompt that never ran, §12 留痕). This is the single
   * sanctioned exception to append-only (enforced at the PG layer via
   * `session_replication_role`, see PgSessionStore). Stores without removal
   * support (in-memory fakes) may implement it as a no-op.
   */
  remove?(sessionId: string, seq: number): Promise<void>;
}

/**
 * One applied compaction interval: every event with `fromSeq <= seq <= toSeq`
 * is replaced on the model-visible surface by the summary (the
 * `compaction/summary` log event itself sits at `seq`).
 */
export interface CompactionRange {
  fromSeq: number;
  toSeq: number;
  summary: string;
  seq: number;
}

/** All compaction intervals in the log, in application order (M4). */
export function compactionRanges(events: readonly SessionEvent[]): CompactionRange[] {
  const ranges: CompactionRange[] = [];
  const removed = removedTurnIndices(events);
  events.forEach((event, i) => {
    if (event.type === 'compaction/summary') {
      if (event.checkpoint) ranges.length = 0;
      if ([...removed].some((index) => index + 1 >= event.fromSeq && index + 1 <= event.toSeq))
        return;
      ranges.push({
        fromSeq: event.fromSeq,
        toSeq: event.toSeq,
        summary: event.summary,
        seq: i + 1,
      });
    }
  });
  return ranges;
}

export function isCompacted(seq: number, ranges: readonly CompactionRange[]): boolean {
  return ranges.some((r) => seq >= r.fromSeq && seq <= r.toSeq);
}

interface SurfaceEntry {
  role: 'user' | 'assistant';
  content: ContentBlock[];
  fromSeq: number;
  toSeq: number;
  citationList?: AnswerCitation[];
  report?: ReplyReport;
  artifacts?: WorkspaceArtifacts;
  artifactVersions?: WorkspaceArtifactVersions;
}

export function compactionSummaryText(summary: string): string {
  return `[compaction summary — earlier conversation condensed]\n${summary}`;
}

/**
 * Seq-aware fold of the event log onto the model-visible surface (docs/design.md
 * §7): `message/*` events append; streaming `replace` settles the last
 * assistant message; M4 `compaction/summary` replaces the covered range
 * IN PLACE — the synthetic summary message takes the position of the first
 * covered event, so surface order stays chronological even though the log is
 * append-only (the compaction event itself sits after the range).
 */
export function foldSurface(events: readonly SessionEvent[]): SurfaceEntry[] {
  const surface: SurfaceEntry[] = [];
  const removed = removedTurnIndices(events);
  const ranges = compactionRanges(events);
  const latestUser = events.some((event) => event.type === 'compaction/summary' && event.checkpoint)
    ? events.reduce((last, event, index) => (event.type === 'message/user' ? index : last), -1)
    : -1;
  const { closed, finals, progress } = turnMessageProjection(events);
  let emitIdx = 0;
  let activeIdx = -1; // range currently covering events
  const pushSummary = (range: CompactionRange): void => {
    surface.push({
      role: 'user',
      content: [{ kind: 'text', text: compactionSummaryText(range.summary) }],
      fromSeq: range.seq,
      toSeq: range.seq,
    });
  };
  events.forEach((event, i) => {
    if (removed.has(i)) return;
    const seq = i + 1;
    // In-place summary insertion at the start of each covered range; the
    // range becomes active so its own events (starting at fromSeq) are
    // skipped below.
    while (emitIdx < ranges.length && ranges[emitIdx]!.fromSeq === seq) {
      pushSummary(ranges[emitIdx]!);
      activeIdx = emitIdx;
      emitIdx += 1;
    }
    if (
      i !== latestUser &&
      activeIdx >= 0 &&
      seq >= ranges[activeIdx]!.fromSeq &&
      seq <= ranges[activeIdx]!.toSeq
    ) {
      return; // covered by the current compaction range
    }
    if (event.type === 'compaction/summary') {
      return; // consumed as a range marker
    }
    switch (event.type) {
      case 'message/user':
        surface.push({ role: 'user', content: event.content, fromSeq: seq, toSeq: seq });
        break;
      case 'message/assistant': {
        if (progress.has(i) || (closed.has(i) && !finals.has(i))) break;
        const content = finals.has(i)
          ? event.content.filter((block) => block.kind !== 'reasoning')
          : event.content;
        const last = surface.at(-1);
        let from = i;
        while (
          from > 0 &&
          events[from]?.type === 'message/assistant' &&
          (events[from] as Extract<SessionEvent, { type: 'message/assistant' }>).surfaceOp ===
            'replace' &&
          events[from - 1]?.type === 'message/assistant'
        )
          from--;
        if (event.surfaceOp === 'replace' && last?.role === 'assistant') {
          last.content = content;
          last.toSeq = seq;
          last.citationList = event.citationList;
          last.report = event.report;
          last.artifacts = event.artifacts;
          last.artifactVersions = event.artifactVersions;
        } else {
          surface.push({
            role: 'assistant',
            content,
            fromSeq: from + 1,
            toSeq: seq,
            ...(event.citationList ? { citationList: event.citationList } : {}),
            ...(event.report ? { report: event.report } : {}),
            ...(event.artifacts?.length ? { artifacts: event.artifacts } : {}),
            ...(event.artifactVersions ? { artifactVersions: event.artifactVersions } : {}),
          });
        }
        break;
      }
      default:
        // Non-message events do not alter the surface.
        break;
    }
  });
  // Trailing ranges (defensive: compaction normally never covers the tail).
  while (emitIdx < ranges.length) {
    pushSummary(ranges[emitIdx]!);
    emitIdx += 1;
  }
  return surface;
}

/**
 * Pure projection of the event log onto the model-visible surface.
 * M4: `compaction/summary` events replace the covered surface range with a
 * synthetic summary message (docs/design.md §7 "compaction 只追加日志事件并
 * replace 表面区间").
 */
export function projectMessages(events: readonly SessionEvent[]): Message[] {
  return foldSurface(events).map(
    ({ role, content, citationList, report, artifacts, artifactVersions }) => ({
      role,
      content,
      ...(citationList ? { citationList } : {}),
      ...(report ? { report } : {}),
      ...(artifacts?.length ? { artifacts } : {}),
      ...(artifactVersions ? { artifactVersions } : {}),
    }),
  );
}
