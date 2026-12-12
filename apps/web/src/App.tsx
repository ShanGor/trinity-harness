import { CompanionMemory } from './companion-memory';
import { renderReplyDocument } from '@trinity-harness/shared';
import { PersonalCalendar } from './personal-calendar';
import { sidebarConversations } from './history-sidebar';
import { workspaceLinkPath, openWorkspaceDocument, openWorkspaceArtifact } from './workspace-links';
import { chatDateHeadings } from './chat-dates';
import { saveHistoryTimezone, useHistoryTimezone } from './history-timezone';
import { publishResponseSpeech } from './response-speech-events';
import { XDuCompanion, companionState } from './x-du-companion';
import type { LlmSessionSettings as ModelSettings, PromptDelivery } from '@trinity-harness/shared';
import {
  newId,
  pendingCreationSchema,
  attachmentMimeType,
  ATTACHMENT_ACCEPT,
} from '@trinity-harness/shared';
import {
  AssistantMemory,
  AssistantHistory,
  AssistantTasks,
  MemoryContextDisclosure,
} from './personal-assistant';
import {
  createContext,
  useContext,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';

import type { ServerEvent, ModelUsage, WebResearchUsage } from '@trinity-harness/shared';
import {
  App as AntdApp,
  Button,
  Collapse,
  Dropdown,
  Flex,
  Form,
  Image,
  Input,
  Layout,
  List,
  Modal,
  Select,
  Table,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { Bubble } from '@ant-design/x';
import {
  CaretRightOutlined,
  StopOutlined,
  PlusOutlined,
  MessageOutlined,
  AppstoreOutlined,
  HistoryOutlined,
  CalendarOutlined,
  DesktopOutlined,
  FileOutlined,
} from '@ant-design/icons';
import ReactMarkdown from 'react-markdown';
import type { ReplyDocument } from '@trinity-harness/shared';
import remarkGfm from 'remark-gfm';

import {
  AcpClient,
  type EventStreamStatus,
  type SessionSummary,
  type TeamView,
  type WorkspaceSelection,
} from '@trinity-harness/client-acp';

import { HistorySidebar, HistoryDivider } from './history-sidebar';
import { ChatComposer } from './chat-composer';
import { EventStreamNotice } from './event-stream-notice';
import './chat-layout.css';
import { MessageControls } from './message-controls';
import { MessageTimestamp } from './message-timestamp';
import { AnswerCitationList } from './answer-citations';
import { ToolResultContent } from './tool-result-content';
import { UsagePanel } from './usage-panel';
import { TurnProgress } from './turn-progress';
import { BrowserActivity } from './browser-activity';
import { ScheduledTasks } from './scheduled-tasks';
import { InboxIndicator } from './inbox-indicator';
import { PersonalComputer } from './personal-computer';
import { WorkspaceBrowser } from './workspace-browser';
import { LlmAdministration, LlmSessionSettings } from './llm-settings';
import { UserManagement } from './user-management';
import { SessionSettingsModal } from './session-settings';
import { IntegrationSettingsModal } from './integration-settings';
import { ToolSettingsModal } from './tool-settings';
import { SpeechSettingsModal } from './speech-settings';
import { loadTimelineWithPrompt } from './conversation-history';
import { transcribeSpeechAudio, openSpeechSynthesisStream } from './speech';
import { PcmPlayer } from './pcm-player';
import { markdownToSpeechText } from './markdown-to-speech';
import { useVoiceCall } from './use-voice-call';
import { VoiceCallPanel } from './voice-call-panel';

import {
  applyTimelineEvent,
  removeChatMessage,
  mergeModelUsage,
  mergeWebResearchUsage,
  mergeWebResearchUsageRecords,
  mergeRecallSelection,
  settleAssistantItems,
  setAssistantApproval,
  mergeAssistantChunk,
  mergeToolUpdate,
  mergeCommittedAssistantMessage,
  mergeCommittedUserMessage,
  newItemKey,
  type AttachmentView,
  type ChatItem,
} from './chat-items';

/**
 * M2 chat UI (docs/design.md §11.5): antd-x components consume the ACP-flavored
 * session/update events produced by the server — no private UI protocol. Auth:
 * bearer token from /api/auth/login, kept in sessionStorage; admin users get
 * an audit tab (docs/design.md §13). M6: session history sidebar, per-user /
 * per-team workspaces (docs/design.md §15), markdown rendering.
 */

const TOKEN_KEY = 'trinity.token';

type Role = 'admin' | 'expert' | 'member' | 'viewer';
type MeUser = { id: string; email: string; role: Role };
type RelatedConversationSource = Pick<SessionSummary, 'sessionId' | 'scope' | 'scheduledRun'>;

type AuditRow = {
  id: string;
  at: string;
  userId: string;
  action: string;
  target?: string;
  result: string;
  sessionId?: string;
};

/** M3: an approval request waiting for the human (docs/design.md §12.2). */
type PendingApproval = {
  approvalId: string;
  toolName: string;
  title: string;
  argsPreview: string;
  deferred?: true;
};

const client = new AcpClient({
  token: () => sessionStorage.getItem(TOKEN_KEY),
});

/** Workspace selector value encoding: 'personal' or `team:<id>`. */
function workspaceValue(ws: WorkspaceSelection): string {
  return ws.scope === 'team' ? `team:${ws.teamId}` : 'personal';
}

function workspaceLabel(s: SessionSummary, teams: TeamView[]): string {
  if (
    s.workspaceMode === 'auto' ||
    s.workspaceUri?.endsWith(`/sessions/${s.userId}/${s.sessionId}`)
  )
    return 'Session workspace';
  if (s.scope !== 'team') {
    const marker = `/${s.userId}/`;
    const index = s.workspaceUri?.lastIndexOf(marker) ?? -1;
    return index < 0 ? 'personal' : `personal / ${s.workspaceUri?.slice(index + marker.length)}`;
  }
  return teams.find((t) => t.teamId === s.scopeId)?.name ?? 'team';
}

export default function App() {
  const { message, modal } = AntdApp.useApp();
  const [user, setUser] = useState<MeUser | null>(null);
  const [userManagementOpen, setUserManagementOpen] = useState(false);
  const [llmAdministrationOpen, setLlmAdministrationOpen] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [headerActionsOpen, setHeaderActionsOpen] = useState(false);
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    void client
      .getHistoryPreferences(controller.signal)
      .then((preferences) => {
        if (!controller.signal.aborted && preferences) saveHistoryTimezone(preferences.timezone);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          void message.warning('Account timezone unavailable; using this browser’s timezone.');
      });
    return () => controller.abort();
  }, [user, message]);

  const [historyCollapsed, setHistoryCollapsed] = useState(
    () => window.matchMedia('(max-width: 600px)').matches,
  );
  const [historyWidthRatio, setHistoryWidthRatio] = useState(0.18);
  const [mode, setMode] = useState<'professional' | 'companion'>('professional');
  const [modeLoading, setModeLoading] = useState(true);
  const [modeSaving, setModeSaving] = useState(false);
  const modeChangePending = useRef(false);
  const modeChangeGeneration = useRef(0);
  const accountId = useRef(user?.id);
  accountId.current = user?.id;
  const [visibleDate, setVisibleDate] = useState<{ sessionId: string; date: string } | null>(null);
  const [memoryProfile, setMemoryProfile] = useState<'professional' | 'companion'>('professional');
  const [page, setPage] = useState<
    | 'conversation'
    | 'tasks'
    | 'history'
    | 'memory'
    | 'scheduled'
    | 'calendar'
    | 'computer'
    | 'audit'
  >('conversation');
  const activityBySession = useRef(
    new Map<string, { sourceSessionId: string; sourceEventId: string; kind: 'chat' | 'work' }[]>(),
  );
  const [activities, setActivities] = useState<
    { sourceSessionId: string; sourceEventId: string; kind: 'chat' | 'work' }[]
  >([]);
  const [queuedPrompts, setQueuedPrompts] = useState<{ promptId: string; text: string }[]>([]);
  const [modelSettingsVersion, setModelSettingsVersion] = useState(0);
  const [draftModelSettings, setDraftModelSettings] = useState<ModelSettings>();
  const pendingModelSettings = useRef<{ settings: ModelSettings; sessionId?: string } | undefined>(
    undefined,
  );
  const composerDrafts = useRef(new Map<string, string>());
  const timelineHistory = useRef(
    new Map<string, { events: ServerEvent[]; before: number | null }>(),
  );
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderBefore, setOlderBefore] = useState<number | null>(null);
  const [mainSessionId, setMainSessionId] = useState<string | null>(null);
  const [creationPending, setCreationPending] = useState(false);
  const creationOperation = useRef<string>(newId());
  const creationPromise = useRef<Promise<string> | null>(null);
  const [draftOrigin, setDraftOrigin] = useState<string | null>(null);
  const [workspaceChosen, setWorkspaceChosen] = useState(false);
  const localFiles = useRef(new Map<string, File>());
  const conversationCache = useRef(
    new Map<
      string,
      {
        items: ChatItem[];
        usage: ModelUsage[];
        retrievalUsage: WebResearchUsage[];
        busy: boolean;
        approval: PendingApproval | null;
        staged: (AttachmentView & { name: string })[];
      }
    >(),
  );
  const currentView = useRef({
    items: [] as ChatItem[],
    usage: [] as ModelUsage[],
    retrievalUsage: [] as WebResearchUsage[],
    busy: false,
    approval: null as PendingApproval | null,
    staged: [] as (AttachmentView & { name: string })[],
  });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('updates') === '1') setPage('scheduled');
    else if (params.get('calendar') === '1') setPage('calendar');
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [integrationSettingsOpen, setIntegrationSettingsOpen] = useState(false);
  const [toolSettingsOpen, setToolSettingsOpen] = useState(false);
  const [speechSettingsOpen, setSpeechSettingsOpen] = useState(false);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [usageRecords, setUsageRecords] = useState<ModelUsage[]>([]);
  const [retrievalUsageRecords, setRetrievalUsageRecords] = useState<WebResearchUsage[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [teams, setTeams] = useState<TeamView[]>([]);
  /** Workspace for the NEXT session (existing sessions keep their own). */
  const [workspace, setWorkspace] = useState<WorkspaceSelection>({ scope: 'personal' });
  const [busy, setBusy] = useState(false);
  const draftResetVersion = 0;
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [policy, setPolicy] = useState<string>('workspace-write');
  const [teamsOpen, setTeamsOpen] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [browsePath, setBrowsePath] = useState('');
  const [folders, setFolders] = useState<string[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  /** M4: attachments staged for the next prompt (uploaded on selection). */
  const [staged, setStaged] = useState<(AttachmentView & { name: string })[]>([]);
  currentView.current = {
    items,
    usage: usageRecords,
    retrievalUsage: retrievalUsageRecords,
    busy,
    approval,
    staged,
  };
  const sessionRef = useRef<string | null>(null);
  const streamRef = useRef<{ close(): void } | null>(null);
  const [streamStatus, setStreamStatus] = useState<{
    sessionId: string;
    status: EventStreamStatus;
  } | null>(null);
  const stopVoiceCallRef = useRef<(() => void) | null>(null);
  const voiceCallTerminalRef = useRef<((sessionId: string, promptId?: string) => void) | null>(
    null,
  );

  useEffect(() => {
    setSettingsOpen(false);
    setHeaderActionsOpen(false);
  }, [sessionId, page]);

  useEffect(() => {
    if (!folderPickerOpen) return;
    let active = true;
    setFoldersLoading(true);
    void client
      .listPersonalFolders(browsePath)
      .then(
        (names) => {
          if (active) setFolders(names);
        },
        (error: unknown) => {
          if (active) {
            setFolders([]);
            message.error(error instanceof Error ? error.message : String(error));
          }
        },
      )
      .finally(() => {
        if (active) setFoldersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [browsePath, folderPickerOpen, message]);

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await client.listSessions());
    } catch {
      // Sidebar refresh is best-effort; the chat itself does not depend on it.
    }
  }, []);

  const refreshTeams = useCallback(async () => {
    try {
      setTeams(await client.listTeams());
    } catch {
      // Team workspaces are optional (endpoint exists when the store does).
    }
  }, []);

  const handleEvent = useCallback(
    (event: ServerEvent, replay = false) => {
      const history = sessionRef.current
        ? timelineHistory.current.get(sessionRef.current)
        : undefined;
      history?.events.push(event);
      if (event.type === 'message/removed') {
        setItems((prev) => removeChatMessage(prev, event.promptId, event.role));
        setQueuedPrompts((prev) => prev.filter((entry) => entry.promptId !== event.promptId));
        return;
      }
      if (event.type === 'session/activity') {
        const id = sessionRef.current;
        if (id) {
          const current = activityBySession.current.get(id) ?? [];
          const next = current.some(
            (entry) =>
              entry.sourceSessionId === event.sourceSessionId &&
              entry.sourceEventId === event.sourceEventId,
          )
            ? current
            : [...current, event];
          activityBySession.current.set(id, next);
          setActivities(next);
        }
        return;
      }
      if (
        event.type === 'session/steering' ||
        event.type === 'session/capability' ||
        event.type === 'message/delivery' ||
        event.type === 'artifact/revision'
      ) {
        setItems((items) => applyTimelineEvent(items, event));
        return;
      }
      if (event.type === 'session/memory_selection') {
        setItems((prev) => mergeRecallSelection(prev, event.receipt));
        return;
      }
      if (event.type === 'session/prompt_queue') {
        if (event.state === 'queued')
          setQueuedPrompts((prev) =>
            prev.some((entry) => entry.promptId === event.promptId)
              ? prev
              : [...prev, { promptId: event.promptId, text: event.text ?? 'Queued request' }],
          );
        else {
          setQueuedPrompts((prev) => prev.filter((entry) => entry.promptId !== event.promptId));
          if (sessionRef.current) {
            voiceCallTerminalRef.current?.(sessionRef.current, event.promptId);
          }
        }
        return;
      }
      if (event.type === 'model/usage') {
        setUsageRecords((records) =>
          records.some((entry) => entry.requestId === event.usage.requestId)
            ? records
            : [...records, event.usage],
        );
        setItems((items) => mergeModelUsage(items, event.usage, newItemKey));
        return;
      }
      if (event.type === 'web/usage') {
        setRetrievalUsageRecords((records) => mergeWebResearchUsageRecords(records, event.usage));
        setItems((items) => mergeWebResearchUsage(items, event.usage, newItemKey));
        return;
      }
      if (event.type === 'error') {
        if (!replay) message.error(event.message);
        setBusy(false);
        setApproval(null);
        setItems((items) =>
          settleAssistantItems(applyTimelineEvent(items, event), 'error', event.message),
        );
        if (sessionRef.current) voiceCallTerminalRef.current?.(sessionRef.current);
        return;
      }
      if (event.type === 'message/committed') {
        if (event.message.role === 'assistant') {
          // Live: fill the optimistic placeholder. Replay: append a new item
          // (see chat-items.ts — the placeholder only exists in the live flow).
          setItems((prev) =>
            mergeCommittedAssistantMessage(
              prev,
              event.message.content,
              newItemKey,
              event.message.at,
              event.message,
            ),
          );
        } else {
          if (event.message.id)
            setQueuedPrompts((prev) => prev.filter((entry) => entry.promptId !== event.message.id));
          // Replayed/relayed user message — skip if we already rendered it
          // locally when the prompt was sent (see chat-items.ts for why the
          // match targets the most recent USER item, not the last item).
          setItems((prev) =>
            mergeCommittedUserMessage(
              prev,
              {
                content: event.message.content,
                id: event.message.id,
                at: event.message.at,
                attachments: event.message.attachments,
              },
              newItemKey,
            ),
          );
        }
        return;
      }
      if (event.type === 'session/update' && event.update.kind === 'agent_message_chunk') {
        const { text } = event.update;
        setItems((prev) =>
          mergeAssistantChunk(prev, text, newItemKey, new Date(Date.now()).toISOString()),
        );
        setBusy(true);
        return;
      }
      if (event.type === 'session/update' && event.update.kind === 'tool_call') {
        const update = event.update;
        setItems((items) =>
          mergeToolUpdate(items, update, newItemKey, new Date(Date.now()).toISOString()),
        );
        return;
      }
      if (event.type === 'session/update' && event.update.kind === 'permission_request') {
        // M3 approval flow (docs/design.md §12.2): surface the gate, wait
        // for the human; the Modal answers via respondApproval.
        const awaitingApproval = event.update.status === 'pending';
        setItems((items) => setAssistantApproval(items, awaitingApproval));
        if (awaitingApproval) {
          setApproval({
            approvalId: event.update.approvalId,
            toolName: event.update.toolName,
            title: event.update.title,
            argsPreview: event.update.argsPreview,
            deferred: event.update.deferred,
          });
        } else {
          setApproval(null);
        }
        return;
      }
      if (event.type === 'session/turn_status') {
        setItems((items) => applyTimelineEvent(items, event));
        if (event.status === 'running' || event.status === 'awaiting_approval') {
          setBusy(true);
          const awaitingApproval = event.status === 'awaiting_approval';
          setItems((items) =>
            items.at(-1)?.role === 'user'
              ? mergeAssistantChunk(items, '', newItemKey, new Date().toISOString())
              : items,
          );
          setItems((items) => setAssistantApproval(items, awaitingApproval));
        }
        if (event.status === 'completed' || event.status === 'aborted') {
          const status = event.status;
          setBusy(false);
          setApproval((pending) => (pending?.deferred ? pending : null));
          setItems((items) => settleAssistantItems(items, status));
          if (sessionRef.current) voiceCallTerminalRef.current?.(sessionRef.current);
        }
      }
    },
    [message],
  );

  const openStream = useCallback(
    (id: string, fromSeq?: number) => {
      streamRef.current?.close();
      streamRef.current = client.openEventStream(
        id,
        {
          onEvent: (event) => {
            if (sessionRef.current === id) handleEvent(event);
          },
          onConnectionState: (status) => {
            if (sessionRef.current !== id) return;
            setStreamStatus({ sessionId: id, status });
            if (
              status.state === 'blocked' ||
              (status.state === 'reconnecting' &&
                (status.retryCount >= 2 || status.disconnectedForMs >= 15_000))
            ) {
              // Bounded metadata only: EventSource URLs carry credentials.
              console.warn('Conversation event connection', status);
            }
          },
          onError: () => {
            if (sessionRef.current !== id) return;
            message.warning({
              key: 'event-stream-processing',
              content: 'A live update could not be processed. Reload to resync the conversation.',
            });
          },
        },
        fromSeq !== undefined ? { afterSeq: fromSeq } : undefined,
      );
    },
    [handleEvent, message],
  );

  const onApprove = useCallback(
    async (outcome: 'allowed' | 'rejected', commandPrefix?: string[]) => {
      if (!approval || !sessionRef.current) return;
      try {
        await client.respondApproval(
          sessionRef.current,
          approval.approvalId,
          outcome,
          commandPrefix,
        );
        setApproval(null);
      } catch (err) {
        message.error(err instanceof Error ? err.message : String(err));
      }
    },
    [approval, message],
  );

  const cancelTurn = useCallback(
    async (throwOnError: boolean): Promise<boolean | void> => {
      if (!sessionRef.current) return;
      try {
        const sessionId = sessionRef.current;
        const result = await client.cancelTurn(sessionId);
        if (sessionRef.current !== sessionId) return;
        setApproval(null);
        if (result.alreadyStopped) {
          setBusy(false);
          setItems((items) => settleAssistantItems(items, 'aborted'));
        }
        return result.alreadyStopped;
      } catch (err) {
        message.error(err instanceof Error ? err.message : String(err));
        if (throwOnError) throw err;
      }
    },
    [message],
  );
  const onCancelTurn = useCallback(() => cancelTurn(false), [cancelTurn]);
  const onVoiceCancelTurn = useCallback(() => cancelTurn(true), [cancelTurn]);

  useEffect(() => {
    return () => streamRef.current?.close();
  }, []);

  // On load: a stored token may still be valid — ask /api/me.
  useEffect(() => {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) {
      setAuthChecked(true);
      return;
    }
    fetch('/api/me', { headers: { authorization: `Bearer ${token}` } })
      .then(async (res) => {
        if (res.ok) {
          const body = (await res.json()) as { user: MeUser };
          setUser(body.user);
          await Promise.all([refreshSessions(), refreshTeams()]);
        } else {
          sessionStorage.removeItem(TOKEN_KEY);
        }
      })
      .catch(() => sessionStorage.removeItem(TOKEN_KEY))
      .finally(() => setAuthChecked(true));
  }, [refreshSessions, refreshTeams]);

  const onLogin = useCallback(
    async (values: { email: string; password: string }) => {
      try {
        const { token, user: loggedIn } = (await client.login(values.email, values.password)) as {
          token: string;
          user: MeUser;
        };
        sessionStorage.setItem(TOKEN_KEY, token);
        setUser(loggedIn);
        await Promise.all([refreshSessions(), refreshTeams()]);
      } catch (err) {
        message.error(err instanceof Error ? err.message : String(err));
      }
    },
    [message, refreshSessions, refreshTeams],
  );

  const logout = useCallback(() => {
    stopVoiceCallRef.current?.();
    sessionStorage.removeItem(TOKEN_KEY);
    activityBySession.current.clear();
    setActivities([]);
    composerDrafts.current.clear();
    conversationCache.current.clear();
    timelineHistory.current.clear();
    setMainSessionId(null);
    setMode('professional');
    setModeLoading(true);
    modeChangeGeneration.current++;
    modeChangePending.current = false;
    setModeSaving(false);
    streamRef.current?.close();
    setUserManagementOpen(false);
    setUser(null);
    setItems([]);
    setUsageRecords([]);
    setRetrievalUsageRecords([]);
    setSessions([]);
    setTeams([]);
    setSessionId(null);
    sessionRef.current = null;
  }, []);

  /** Opens the event stream and marks the session active. */
  const activateSession = useCallback(
    (id: string, fromSeq?: number) => {
      sessionRef.current = id;
      setSessionId(id);
      openStream(id, fromSeq);
    },
    [openStream],
  );

  const saveCurrentView = useCallback(() => {
    conversationCache.current.set(sessionRef.current ?? 'new', currentView.current);
  }, []);

  const ensureSession = useCallback(
    async (title?: string): Promise<string> => {
      if (modeLoading || modeChangePending.current)
        throw new Error('Account mode is still loading.');
      if (sessionRef.current) return sessionRef.current;
      if (creationPromise.current) return creationPromise.current;
      setCreationPending(true);
      if (user)
        sessionStorage.setItem(
          `trinity.pendingCreation:${user.id}`,
          JSON.stringify({
            operationId: creationOperation.current,
            profile: mode,
            policy: mode === 'companion' ? 'workspace-write' : policy,
            ...(mode === 'professional' && workspaceChosen ? { workspace } : {}),
            ...(title ? { title } : {}),
          }),
        );
      const pending = client.createSession(
        title,
        mode === 'companion' ? 'workspace-write' : policy,
        mode === 'professional' && workspaceChosen ? workspace : undefined,
        {
          kind: 'chat',
          profile: mode,
          creationOperationId: creationOperation.current,
          ...((draftOrigin ?? mainSessionId)
            ? { originSessionId: (draftOrigin ?? mainSessionId)! }
            : {}),
        },
      );
      creationPromise.current = pending;
      try {
        const id = await pending;
        if (pendingModelSettings.current) pendingModelSettings.current.sessionId = id;
        if (user) sessionStorage.removeItem(`trinity.pendingCreation:${user.id}`);
        activateSession(id);
        setCreationPending(false);
        await refreshSessions();
        return id;
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status && status >= 400 && status < 500) {
          setCreationPending(false);
          if (user) sessionStorage.removeItem(`trinity.pendingCreation:${user.id}`);
          creationOperation.current = newId();
        }
        throw error;
      } finally {
        creationPromise.current = null;
      }
    },
    [
      activateSession,
      mainSessionId,
      mode,
      modeLoading,
      policy,
      refreshSessions,
      workspace,
      workspaceChosen,
      user,
      draftOrigin,
    ],
  );

  const switchSession = useCallback(
    (id: string) => {
      setPage('conversation');
      void refreshSessions();
      if (id === sessionRef.current) return;
      stopVoiceCallRef.current?.();
      saveCurrentView();
      setOlderBefore(timelineHistory.current.get(id)?.before ?? null);
      setLoadingOlder(false);
      const cached = conversationCache.current.get(id);
      setActivities(activityBySession.current.get(id) ?? []);
      setItems(cached?.items ?? []);
      setUsageRecords(cached?.usage ?? []);
      setRetrievalUsageRecords(cached?.retrievalUsage ?? []);
      setQueuedPrompts([]);
      setApproval(cached?.approval ?? null);
      setStaged(cached?.staged ?? []);
      setBusy(cached?.busy ?? false);
      if (cached) {
        activateSession(id);
        return;
      }
      streamRef.current?.close();
      sessionRef.current = id;
      setSessionId(id);
      void loadTimelineWithPrompt(client, id, undefined, () => sessionRef.current !== id)
        .then((timeline) => {
          if (sessionRef.current !== id) return;
          timelineHistory.current.set(id, { events: [], before: timeline.nextBefore });
          for (const event of timeline.events) handleEvent(event, true);
          setOlderBefore(timeline.nextBefore);
          activateSession(id, timeline.lastSeq);
        })
        .catch((error: unknown) => {
          if (sessionRef.current === id) message.error(String(error));
        });
    },
    [activateSession, saveCurrentView, refreshSessions, handleEvent, message],
  );

  const newChat = useCallback(() => {
    stopVoiceCallRef.current?.();
    saveCurrentView();
    setPage('conversation');
    setOlderBefore(null);
    streamRef.current?.close();
    const cached = conversationCache.current.get('new');
    setItems([]);
    setUsageRecords([]);
    setRetrievalUsageRecords([]);
    setApproval(null);
    setStaged(cached?.staged ?? []);
    setBusy(false);
    sessionRef.current = null;
    setSessionId(null);
    setDraftModelSettings(undefined);
    pendingModelSettings.current = undefined;
    setDraftOrigin(null);
    setWorkspaceChosen(false);
    setCreationPending(false);
    creationOperation.current = newId();
  }, [saveCurrentView]);

  const startRelatedConversation = useCallback(
    (session: RelatedConversationSource, sourceItems: ChatItem[]) => {
      const brief = session.scheduledRun
        ? `Discuss the result of scheduled run ${session.sessionId}:\n\n${
            [...sourceItems]
              .reverse()
              .find((item) => item.role === 'assistant' && item.final)
              ?.content?.slice(0, 2000) ?? 'Open the linked run for its result.'
          }`
        : session.scope === 'team'
          ? ''
          : ([...sourceItems].reverse().find((item) => item.role === 'user')?.content ?? '');
      if (brief) {
        composerDrafts.current.set('new', brief);
        if (user) sessionStorage.setItem(`trinity.draft:${user.id}:new`, brief);
      }
      newChat();
      setDraftOrigin(session.sessionId);
    },
    [newChat, user],
  );

  const createRelatedConversation = useCallback(
    async (session: RelatedConversationSource): Promise<void> => {
      try {
        let sourceItems = session.sessionId === sessionRef.current ? currentView.current.items : [];
        if (session.scope !== 'team' && session.sessionId !== sessionRef.current) {
          const timeline = await loadTimelineWithPrompt(client, session.sessionId);
          sourceItems = timeline.events.reduce(applyTimelineEvent, [] as ChatItem[]);
        }
        startRelatedConversation(session, sourceItems);
      } catch (error: unknown) {
        message.error(String(error));
      }
    },
    [message, startRelatedConversation],
  );

  const shareAnswerLink = useCallback(
    async (session: SessionSummary): Promise<void> => {
      try {
        let sourceItems = session.sessionId === sessionRef.current ? currentView.current.items : [];
        if (session.sessionId !== sessionRef.current) {
          const timeline = await loadTimelineWithPrompt(client, session.sessionId);
          sourceItems = timeline.events.reduce(applyTimelineEvent, [] as ChatItem[]);
        }
        const answer = [...sourceItems]
          .reverse()
          .find((item) => item.role === 'assistant' && item.final && item.messageId);
        if (!answer?.messageId) {
          message.error('No completed answer is available to share.');
          return;
        }
        await client.shareBack(session.sessionId, answer.messageId);
        message.success('Answer link shared to Main chat.');
      } catch (error: unknown) {
        message.error(String(error));
      }
    },
    [message],
  );

  useEffect(() => {
    if (!user) return;
    let active = true;
    setModeLoading(true);
    const controller = new AbortController();
    void client
      .getConversationPreferences(controller.signal)
      .then(async ({ profile }) => {
        if (!active) return null;
        setMode(profile);
        setMemoryProfile(profile);
        return client.ensureMainChat(profile);
      })
      .then(async (id) => {
        if (!active || !id) return;
        setMainSessionId(id);
        let recovered: string | undefined;
        const raw = sessionStorage.getItem(`trinity.pendingCreation:${user.id}`);
        if (raw) {
          let value: unknown;
          try {
            value = JSON.parse(raw);
          } catch {
            value = null;
          }
          const saved = pendingCreationSchema.safeParse(value);
          if (saved.success) {
            setCreationPending(true);
            creationOperation.current = saved.data.operationId;
            setPolicy(saved.data.policy);
            if (saved.data.workspace) {
              setWorkspace(saved.data.workspace);
              setWorkspaceChosen(true);
            }
            recovered = await client.createSession(
              saved.data.title,
              saved.data.policy,
              saved.data.workspace,
              {
                kind: 'chat',
                profile: saved.data.profile ?? 'professional',
                creationOperationId: saved.data.operationId,
              },
            );
            sessionStorage.removeItem(`trinity.pendingCreation:${user.id}`);
            const draft = sessionStorage.getItem(`trinity.draft:${user.id}:new`);
            if (draft) {
              composerDrafts.current.set(recovered, draft);
              sessionStorage.setItem(`trinity.draft:${user.id}:${recovered}`, draft);
            }
            setCreationPending(false);
          } else sessionStorage.removeItem(`trinity.pendingCreation:${user.id}`);
        }
        await refreshSessions();
        if (active) {
          setModeLoading(false);
          if (!sessionRef.current) switchSession(recovered ?? id);
        }
      })
      .catch((error: unknown) => {
        if (active) void message.error(error instanceof Error ? error.message : String(error));
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [user, message, refreshSessions, switchSession]);

  const changeAccountMode = useCallback(
    async (profile: 'professional' | 'companion', persist = true): Promise<void> => {
      if (!user || modeChangePending.current || creationPending || modeLoading) return;
      modeChangePending.current = true;
      const generation = ++modeChangeGeneration.current;
      const current = (): boolean =>
        generation === modeChangeGeneration.current && accountId.current === user.id;
      setModeSaving(true);
      try {
        const id = await client.ensureMainChat(profile);
        if (!current()) return;
        if (persist) await client.setConversationPreferences({ profile });
        if (!current()) return;
        setMode(profile);
        setMemoryProfile(profile);
        setMainSessionId(id);
        await refreshSessions();
        if (current() && sessionRef.current) switchSession(id);
      } catch (error) {
        if (current()) void message.error(error instanceof Error ? error.message : String(error));
      } finally {
        if (current()) {
          modeChangePending.current = false;
          setModeSaving(false);
        }
      }
    },
    [user, creationPending, modeLoading, message, refreshSessions, switchSession],
  );

  useEffect(() => {
    if (!user || modeLoading) return;
    const controller = new AbortController();
    const refreshMode = (): void => {
      void client
        .getConversationPreferences(controller.signal)
        .then(({ profile }) => {
          if (!controller.signal.aborted && profile !== mode)
            void changeAccountMode(profile, false);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted)
            void message.error(error instanceof Error ? error.message : String(error));
        });
    };
    window.addEventListener('focus', refreshMode);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refreshMode);
    };
  }, [user, mode, modeLoading, changeAccountMode, message]);

  const exportSession = useCallback(
    async (id: string) => {
      try {
        const blob = await client.exportSession(id);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `session-${id}.json`;
        document.body.append(link);
        link.click();
        link.remove();
        requestAnimationFrame(() => URL.revokeObjectURL(url));
      } catch (err) {
        message.error(err instanceof Error ? err.message : String(err));
      }
    },
    [message],
  );

  const confirmDeleteSession = useCallback(
    (id: string) => {
      modal.confirm({
        title: 'Delete this session from history?',
        content: 'The session will close and can no longer be opened.',
        okText: 'Delete',
        okButtonProps: { danger: true },
        async onOk() {
          try {
            await client.deleteSession(id);
            if (sessionRef.current === id) newChat();
            await refreshSessions();
          } catch (err) {
            message.error(err instanceof Error ? err.message : String(err));
            throw err;
          }
        },
      });
    },
    [message, modal, newChat, refreshSessions],
  );

  /** Stage locally; first submit commits the immutable session identity. */
  const onStageFile = useCallback(
    (file: File, origin: 'file' | 'paste' = 'file') => {
      const mimeType = attachmentMimeType(file.type, file.name);
      if (file.size > 20 * 1024 * 1024 || !mimeType) {
        message.error('Choose an image, PDF, or UTF-8 text/source file up to 20 MB.');
        return false;
      }
      const uri = URL.createObjectURL(file);
      localFiles.current.set(uri, file);
      const operationId = newId();
      setStaged((prev) => [
        ...prev,
        {
          kind: mimeType.startsWith('image/') ? 'image' : 'file',
          origin,
          operationId,
          size: file.size,
          uri,
          mimeType,
          name: file.name,
        },
      ]);
      return true;
    },
    [message],
  );

  const onSubmit = useCallback(
    async (
      text: string,
      onPromptId?: (promptId: string) => void,
      delivery?: PromptDelivery,
      inputMode?: 'steer' | 'queue',
      inputId?: string,
    ) => {
      // A phone utterance must not submit or clear files staged with the text draft.
      const submittedAttachments = delivery ? [] : staged;
      const trimmed = text.trim();
      if (
        modeLoading ||
        modeChangePending.current ||
        (!trimmed && submittedAttachments.length === 0) ||
        (busy && sessionRef.current !== mainSessionId && inputMode !== 'steer')
      )
        return false;
      if (busy && inputMode === 'steer' && sessionRef.current) {
        const targetSession = sessionRef.current;
        const promptId = [...currentView.current.items]
          .reverse()
          .find((item) => item.role === 'user' && !item.removed)?.messageId;
        if (!promptId) {
          message.error('Waiting for the active task identity.');
          return false;
        }
        try {
          const attachments = [];
          for (const attachment of submittedAttachments) {
            const file = localFiles.current.get(attachment.uri);
            const uploaded = file
              ? await client.uploadAttachment(
                  targetSession,
                  file,
                  attachment.mimeType ?? file.type,
                  file.name,
                  attachment.operationId,
                  attachment.origin,
                )
              : attachment;
            attachments.push({
              uri: uploaded.uri,
              mimeType: uploaded.mimeType ?? 'application/octet-stream',
            });
          }
          await client.sendPrompt(
            targetSession,
            trimmed || '[see attachments]',
            attachments,
            undefined,
            { inputId: inputId ?? newId(), promptId },
          );
          setStaged((current) =>
            current.filter((item) => !submittedAttachments.some((sent) => sent.uri === item.uri)),
          );
          for (const attachment of submittedAttachments) {
            URL.revokeObjectURL(attachment.uri);
            localFiles.current.delete(attachment.uri);
          }
          return true;
        } catch (error) {
          message.error(error instanceof Error ? error.message : String(error));
          return false;
        }
      }
      if (sessionRef.current === mainSessionId && mainSessionId) {
        try {
          const attachments = [];
          for (const attachment of submittedAttachments) {
            const file = localFiles.current.get(attachment.uri);
            const uploaded = file
              ? await client.uploadAttachment(
                  mainSessionId,
                  file,
                  attachment.mimeType ?? file.type,
                  file.name,
                  attachment.operationId,
                  attachment.origin,
                )
              : attachment;
            attachments.push({
              uri: uploaded.uri,
              mimeType: uploaded.mimeType ?? 'application/octet-stream',
            });
          }
          const promptId = await client.sendPrompt(
            mainSessionId,
            trimmed || '[see attachments]',
            attachments,
            ...(delivery ? [delivery] : []),
          );
          if (promptId) onPromptId?.(promptId);
          if (!delivery)
            setStaged((current) =>
              current.filter((item) => !submittedAttachments.some((sent) => sent.uri === item.uri)),
            );
          for (const attachment of submittedAttachments) {
            URL.revokeObjectURL(attachment.uri);
            localFiles.current.delete(attachment.uri);
          }
          return true;
        } catch (error) {
          message.error(error instanceof Error ? error.message : String(error));
          return false;
        }
      }
      if (trimmed.length === 0 && submittedAttachments.length === 0) return;
      const sent = submittedAttachments.map(({ kind, uri, mimeType }) => ({ kind, uri, mimeType }));
      const mimeList = submittedAttachments.map(({ uri, mimeType }) => ({
        uri,
        mimeType: mimeType ?? 'application/octet-stream',
        operationId: submittedAttachments.find((item) => item.uri === uri)?.operationId,
        origin: submittedAttachments.find((item) => item.uri === uri)?.origin,
      }));
      setBusy(true);
      const userKey = newItemKey();
      setItems((prev) => [
        ...prev,
        {
          key: userKey,
          role: 'user',
          at: new Date(Date.now()).toISOString(),
          content: trimmed || '[attachments]',
          streaming: false,
          tools: [],
          attachments: sent,
        },
        {
          key: newItemKey(),
          role: 'assistant',
          at: new Date(Date.now()).toISOString(),
          content: '',
          streaming: true,
          tools: [],
          attachments: [],
        },
      ]);
      try {
        // First prompt of a session doubles as its sidebar title.
        const id = await ensureSession(trimmed.slice(0, 60) || undefined);
        const pendingSettings = pendingModelSettings.current;
        if (pendingSettings?.sessionId === id) {
          const current = await client.getLlmSessionSettings(id);
          await client.setLlmSessionSettings(id, current.expectedLastSeq, pendingSettings.settings);
          pendingModelSettings.current = undefined;
          setModelSettingsVersion((value) => value + 1);
        }
        for (const attachment of mimeList) {
          const file = localFiles.current.get(attachment.uri);
          if (file) {
            const uploaded = await client.uploadAttachment(
              id,
              file,
              attachment.mimeType ?? file.type,
              file.name,
              attachment.operationId,
              attachment.origin,
            );
            attachment.uri = uploaded.uri;
            attachment.mimeType = uploaded.mimeType;
          }
        }
        const promptId = await client.sendPrompt(
          id,
          trimmed || '[see attachments]',
          mimeList,
          ...(delivery ? [delivery] : []),
        );
        if (promptId) onPromptId?.(promptId);
        if (promptId && sessionRef.current === id)
          setItems((items) =>
            items.map((item) =>
              item.key === userKey
                ? {
                    ...item,
                    messageId: promptId,
                    attachments: item.attachments.map((attachment, index) => ({
                      ...attachment,
                      uri: mimeList[index]?.uri ?? attachment.uri,
                    })),
                  }
                : item,
            ),
          );
        for (const attachment of submittedAttachments) {
          if (localFiles.current.has(attachment.uri)) {
            URL.revokeObjectURL(attachment.uri);
            localFiles.current.delete(attachment.uri);
          }
        }
        if (!delivery)
          setStaged((current) =>
            current.filter((item) => !submittedAttachments.some((sent) => sent.uri === item.uri)),
          );
        await refreshSessions();
        return true;
      } catch (err) {
        message.error(err instanceof Error ? err.message : String(err));
        setBusy(false);
        setItems((items) => settleAssistantItems(items, 'error'));
        return false;
      }
    },
    [
      mainSessionId,
      mode,
      modeLoading,
      workspaceChosen,
      busy,
      ensureSession,
      message,
      refreshSessions,
      staged,
    ],
  );

  const voiceCall = useVoiceCall({
    items,
    busy,
    approvalPending: !!approval,
    getSessionId: () => sessionRef.current,
    onSubmit,
    onCancelTurn: onVoiceCancelTurn,
    onError: (detail) => message.error(detail),
  });
  stopVoiceCallRef.current = voiceCall.controller.stop;
  voiceCallTerminalRef.current = (id, promptId) =>
    voiceCall.controller.onTurnTerminal(id, promptId);
  const startVoiceCall = useCallback(() => {
    voiceCall.setMinimized(false);
    void voiceCall.controller.start();
  }, [voiceCall.controller, voiceCall.setMinimized]);
  const showVoiceCallText = useCallback(() => {
    setPage('conversation');
    voiceCall.setMinimized(true);
  }, [voiceCall.setMinimized]);

  const unrecordedTurns = useMemo(() => {
    const recorded = new Set([
      ...usageRecords.map((record) => record.promptId),
      ...retrievalUsageRecords.map((record) => record.promptId),
    ]);
    return items.filter(
      (item) => item.role === 'user' && (!item.messageId || !recorded.has(item.messageId)),
    ).length;
  }, [items, usageRecords, retrievalUsageRecords]);
  const loadOlder = useCallback(async (): Promise<void> => {
    const id = sessionRef.current;
    const history = id ? timelineHistory.current.get(id) : undefined;
    if (!id || !history || history.before === null || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await loadTimelineWithPrompt(
        client,
        id,
        history.before,
        () => sessionRef.current !== id,
      );
      if (sessionRef.current !== id) return;
      history.events = [...page.events, ...history.events];
      history.before = page.nextBefore;
      setItems(history.events.reduce(applyTimelineEvent, [] as ChatItem[]));
      setUsageRecords((current) => {
        const records = page.events.flatMap((event) =>
          event.type === 'model/usage' ? [event.usage] : [],
        );
        return [
          ...records.filter(
            (record) => !current.some((entry) => entry.requestId === record.requestId),
          ),
          ...current,
        ];
      });
      setRetrievalUsageRecords((current) => {
        const records = page.events.flatMap((event) =>
          event.type === 'web/usage' ? [event.usage] : [],
        );
        const latestPage = records.reduce(mergeWebResearchUsageRecords, []);
        return [
          ...latestPage.filter(
            (record) => !current.some((entry) => entry.attemptId === record.attemptId),
          ),
          ...current,
        ];
      });
      setOlderBefore(page.nextBefore);
    } catch (error) {
      if (sessionRef.current === id) message.error(String(error));
    } finally {
      if (sessionRef.current === id) setLoadingOlder(false);
    }
  }, [loadingOlder, message]);
  const conversationSessions = useMemo(
    () =>
      sidebarConversations(sessions).filter((entry) => (entry.profile ?? 'professional') === mode),
    [sessions, mode],
  );
  const linkedActiveIds = useMemo(
    () =>
      sessions
        .filter(
          (entry) =>
            entry.originSessionId === mainSessionId &&
            entry.profile !== 'companion' &&
            entry.sessionRole !== 'main' &&
            ['queued', 'running', 'needs_approval'].includes(entry.taskState ?? ''),
        )
        .slice(0, 12)
        .map((entry) => entry.sessionId)
        .join(','),
    [sessions, mainSessionId],
  );
  useEffect(() => {
    const handles = linkedActiveIds
      .split(',')
      .filter(Boolean)
      .map((id) =>
        client.openEventStream(id, {
          onEvent: (event) => {
            if (
              event.type === 'session/turn_status' ||
              (event.type === 'session/update' && event.update.kind === 'permission_request')
            )
              void refreshSessions();
          },
        }),
      );
    return () => {
      for (const handle of handles) handle.close();
    };
  }, [linkedActiveIds, refreshSessions]);
  const activeSession = sessions.find((s) => s.sessionId === sessionId);
  const activeTitle = activeSession?.title;
  const isMain =
    !!sessionId && (activeSession?.sessionRole === 'main' || sessionId === mainSessionId);
  const effectiveMode = activeSession?.profile ?? (sessionId ? 'professional' : mode);

  const chatPanel = (
    <div className="chat-panel" hidden={page !== 'conversation'}>
      {items.length === 0 && (
        <div className="empty-chat-state">
          <img src="/branding/trinity-logo.png" alt="Trinity logo" />
          <span className="eyebrow">
            {effectiveMode === 'companion' ? 'A LITTLE COMPANY, A NEW STORY' : 'FROM IDEA TO DONE'}
          </span>
          <Typography.Title level={2}>
            {effectiveMode === 'companion'
              ? 'What’s on your mind?'
              : 'What would you like to work on?'}
          </Typography.Title>
          <Typography.Text className="empty-chat-description">
            {effectiveMode === 'companion'
              ? 'A companion space with its own long-term memory and no workspace.'
              : 'Research a topic, build something, or tackle a task in your workspace.'}
          </Typography.Text>
          <div className="empty-chat-capabilities" aria-label="Things you can work on">
            {(effectiveMode === 'companion'
              ? ['Talk together', 'Continue a story', 'Learn through play']
              : ['Research & synthesize', 'Build & refine', 'Review & improve']
            ).map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        </div>
      )}
      {olderBefore !== null && (
        <Button loading={loadingOlder} onClick={() => void loadOlder()}>
          Load older messages
        </Button>
      )}
      {items.length > 0 && (
        <ChatTranscript
          key={sessionId}
          items={items}
          sessionId={sessionId}
          busy={busy}
          onEvent={user?.role === 'viewer' ? undefined : handleEvent}
          canAmendLast={queuedPrompts.length === 0}
          groupDates={isMain}
          onVisibleDate={setVisibleDate}
        />
      )}
      {isMain && activities.length > 0 && (
        <div className="linked-work-cards" aria-label="Shared answers">
          {activities.slice(-8).map((entry) => (
            <Button
              key={`${entry.sourceSessionId}-${entry.sourceEventId}`}
              onClick={() => switchSession(entry.sourceSessionId)}
            >
              {'Shared conversation answer'} ↗
            </Button>
          ))}
        </div>
      )}
      {isMain &&
        sessions.some(
          (entry) =>
            entry.profile !== 'companion' &&
            entry.sessionRole !== 'main' &&
            !entry.scheduledRun &&
            entry.originSessionId === sessionId,
        ) && (
          <div className="linked-work-cards" aria-label="Linked work">
            {sessions
              .filter(
                (entry) =>
                  entry.profile !== 'companion' &&
                  entry.sessionRole !== 'main' &&
                  !entry.scheduledRun &&
                  entry.originSessionId === sessionId,
              )
              .slice(0, 6)
              .map((entry) => (
                <Button key={entry.sessionId} onClick={() => switchSession(entry.sessionId)}>
                  {entry.scope === 'team' ? 'Team task' : entry.title || 'Work'} ·{' '}
                  {entry.taskState?.replaceAll('_', ' ') ?? 'draft'}
                </Button>
              ))}
          </div>
        )}

      {!sessionId && draftOrigin && (
        <Typography.Paragraph className="related-work-source">
          Related conversation linked. Review the brief before Start. A session workspace is created
          unless you choose a folder.
        </Typography.Paragraph>
      )}
      {!sessionId && mode === 'professional' && (
        <div className="work-setup">
          <Typography.Text strong>Workspace</Typography.Text>
          <Select
            aria-label="Conversation workspace"
            placeholder="Session workspace (automatic)"
            disabled={creationPending || modeLoading || modeSaving}
            value={workspaceChosen ? workspaceValue(workspace) : 'automatic'}
            options={[
              { value: 'automatic', label: 'Session workspace (automatic)' },
              { value: 'personal', label: 'Choose personal folder' },
              ...teams.map((team) => ({
                value: `team:${team.teamId}`,
                label: `${team.name} · shared with team`,
              })),
            ]}
            onChange={(value) => {
              if (value === 'personal') {
                setBrowsePath(workspace.scope === 'personal' ? (workspace.path ?? '') : '');
                setFolderPickerOpen(true);
                return;
              }
              setWorkspaceChosen(value !== 'automatic');
              setWorkspace(
                value === 'automatic'
                  ? { scope: 'personal' }
                  : { scope: 'team', teamId: value.slice(5) },
              );
            }}
          />
          {workspaceChosen && workspace.scope === 'personal' && (
            <Button
              disabled={creationPending || modeLoading || modeSaving}
              onClick={() => {
                setBrowsePath(workspace.path ?? '');
                setFolderPickerOpen(true);
              }}
            >
              {workspace.path || 'Personal root · choose folder'}
            </Button>
          )}
          <Select
            aria-label="Conversation permissions"
            value={policy}
            disabled={creationPending || modeLoading || modeSaving}
            onChange={setPolicy}
            options={[
              { value: 'workspace-write', label: 'Workspace write · ask' },
              { value: 'read-only', label: 'Read only' },
            ]}
          />
        </div>
      )}
      {creationPending && !sessionId && (
        <div role="status">
          Resolving conversation creation…{' '}
          <Button
            onClick={() =>
              void ensureSession().catch((error: unknown) => message.error(String(error)))
            }
          >
            Retry connection
          </Button>
        </div>
      )}
      {isMain && queuedPrompts.length > 0 && (
        <div className="queued-prompts" role="status">
          <Typography.Text strong>Queued · {queuedPrompts.length}</Typography.Text>
          {queuedPrompts.map((entry, index) => {
            const item: ChatItem = {
              key: entry.promptId,
              messageId: entry.promptId,
              role: 'user',
              content: entry.text,
              streaming: false,
              tools: [],
              attachments: [],
            };
            return (
              <div key={entry.promptId}>
                <Typography.Paragraph ellipsis>{entry.text}</Typography.Paragraph>
                <MessageControls
                  client={client}
                  sessionId={sessionId}
                  item={item}
                  prompt={item}
                  editable={index === queuedPrompts.length - 1}
                  busy={true}
                  onEvent={handleEvent}
                />
              </div>
            );
          })}
        </div>
      )}
      <div className="composer-dock">
        <div className="composer-card">
          {staged.length > 0 && (
            <div className="composer-attachments" role="group" aria-label="Attached files">
              {staged.map((att) =>
                att.kind === 'image' ? (
                  <div className="staged-image-card" key={att.uri}>
                    <AttachmentItem attachment={att} size={48} />
                    <Typography.Text ellipsis title={att.name} className="staged-image-name">
                      {att.name}
                    </Typography.Text>
                    <Button
                      className="staged-image-remove"
                      type="text"
                      shape="circle"
                      size="small"
                      aria-label={`Remove ${att.name}`}
                      onClick={() => setStaged((prev) => prev.filter((s) => s.uri !== att.uri))}
                    >
                      ×
                    </Button>
                  </div>
                ) : (
                  <Tag
                    className="staged-file-tag"
                    key={att.uri}
                    closable
                    onClose={() => setStaged((prev) => prev.filter((s) => s.uri !== att.uri))}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const file = localFiles.current.get(att.uri);
                        if (att.mimeType === 'text/plain' && file)
                          void file
                            .slice(0, 8000)
                            .text()
                            .then((text) => {
                              modal.info({
                                title: att.name,
                                content: (
                                  <pre
                                    style={{
                                      whiteSpace: 'pre-wrap',
                                      maxHeight: 400,
                                      overflow: 'auto',
                                    }}
                                  >
                                    {text}
                                    {file.size > 8000 ? '\n…Preview truncated' : ''}
                                  </pre>
                                ),
                                width: 700,
                              });
                            });
                      }}
                    >
                      📄 {att.name} {att.size ? `(${att.size.toLocaleString()} bytes)` : ''}
                    </button>
                  </Tag>
                ),
              )}
            </div>
          )}
          <Flex gap={8} align="center" className="chat-composer">
            <Upload
              beforeUpload={(file) => {
                void onStageFile(file as unknown as File);
                return false; // keep antd from posting the file itself
              }}
              showUploadList={false}
              accept={ATTACHMENT_ACCEPT}
              disabled={busy && !isMain}
            >
              <Button
                icon={<span>＋</span>}
                disabled={busy && !isMain}
                aria-label="Attach image, PDF, or text/source file"
              />
            </Upload>
            <div className="chat-composer-input">
              <ChatComposer
                draftOwner={user?.id}
                draftStore={composerDrafts.current}
                draftKey={sessionId ?? 'new'}
                canQueue={isMain}
                canSteer={!!sessionId}
                busy={busy}
                placeholder={
                  effectiveMode === 'companion' ? 'Let’s talk…' : 'Ask anything or describe a task…'
                }
                resetVersion={draftResetVersion}
                voiceTranscribe={transcribeSpeechAudio}
                onStartVoiceCall={startVoiceCall}
                voiceCallDisabled={
                  busy ||
                  !!approval ||
                  creationPending ||
                  modeLoading ||
                  modeSaving ||
                  voiceCall.snapshot.active
                }
                onStagePaste={(text) =>
                  onStageFile(new File([text], 'pasted-text.txt', { type: 'text/plain' }), 'paste')
                }
                onSubmit={(text, inputMode, inputId) =>
                  onSubmit(text, undefined, undefined, inputMode, inputId)
                }
                onCancel={onCancelTurn}
              />
            </div>
          </Flex>
          <div className="composer-model-toolbar">
            <LlmSessionSettings
              key={`${sessionId ?? 'new'}:${llmAdministrationOpen}:${modelSettingsVersion}`}
              compact
              client={client}
              sessionId={sessionId ?? undefined}
              draftSettings={sessionId ? undefined : draftModelSettings}
              onDraftChange={(settings) => {
                setDraftModelSettings(settings);
                pendingModelSettings.current = { settings };
              }}
              onApplied={() => {
                if (pendingModelSettings.current?.sessionId === sessionId)
                  pendingModelSettings.current = undefined;
              }}
              readOnly={user?.role === 'viewer' || busy || creationPending}
            />
          </div>
        </div>
        <p className="composer-hint">Enter to send · Shift + Enter for a new line</p>
      </div>
    </div>
  );

  const auditPanel = user?.role === 'admin' ? <AuditTable /> : null;

  if (!authChecked) {
    return null;
  }

  if (!user) {
    return (
      <div className="login-screen">
        <Form className="login-card" layout="vertical" requiredMark={false} onFinish={onLogin}>
          <img className="login-logo" src="/branding/trinity-logo.png" alt="Trinity logo" />
          <span className="eyebrow">YOUR PERSONAL AI WORKSPACE</span>
          <Typography.Title level={2}>Welcome to Trinity</Typography.Title>
          <Typography.Paragraph type="secondary">
            A little clarity. A world of possibilities.
          </Typography.Paragraph>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email' }]}>
            <Input autoComplete="username" />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            Sign in
          </Button>
        </Form>
      </div>
    );
  }

  return (
    <Layout className="trinity-shell">
      <HistorySidebar collapsed={historyCollapsed} widthRatio={historyWidthRatio}>
        <div className="sider-brand">
          <img src="/branding/trinity-logo.png" alt="Trinity logo" />
          <div>
            <strong>Trinity</strong>
            <span>AI Workspace</span>
          </div>
        </div>
        <div className="sidebar-scroll">
          <nav className="sidebar-navigation" aria-label="Workspace navigation">
            <Button
              className="new-chat-button"
              type="text"
              disabled={creationPending || modeLoading || modeSaving}
              onClick={newChat}
            >
              <PlusOutlined aria-hidden="true" /> New
            </Button>
            <Button
              type="text"
              onClick={() => mainSessionId && switchSession(mainSessionId)}
              aria-current={isMain && page === 'conversation' ? 'page' : undefined}
            >
              <MessageOutlined aria-hidden="true" />
              {'Main chat'}
            </Button>
            <Button
              type="text"
              onClick={() => {
                void refreshSessions();
                setPage('tasks');
              }}
              aria-current={page === 'tasks' ? 'page' : undefined}
            >
              <AppstoreOutlined aria-hidden="true" /> Tasks{' '}
              {sessions.filter(
                (entry) =>
                  entry.profile !== 'companion' &&
                  entry.sessionRole !== 'main' &&
                  ['queued', 'running', 'needs_approval', 'needs_input'].includes(
                    entry.taskState ?? '',
                  ),
              ).length || ''}
            </Button>
            <Button
              type="text"
              onClick={() => setPage('history')}
              aria-current={page === 'history' ? 'page' : undefined}
            >
              <HistoryOutlined aria-hidden="true" />
              {'History'}
            </Button>
            <Button
              type="text"
              aria-current={page === 'calendar' ? 'page' : undefined}
              onClick={() => setPage('calendar')}
            >
              <CalendarOutlined aria-hidden="true" />
              {'Calendar'}
            </Button>
            <Button
              type="text"
              aria-current={page === 'scheduled' ? 'page' : undefined}
              onClick={() => setPage('scheduled')}
            >
              <CalendarOutlined aria-hidden="true" />
              {'Scheduled'}
            </Button>
            <InboxIndicator client={client} onOpen={() => setPage('scheduled')} />
            <Button
              type="text"
              aria-current={page === 'computer' ? 'page' : undefined}
              onClick={() => {
                void refreshSessions();
                setPage('computer');
              }}
            >
              <DesktopOutlined aria-hidden="true" />
              {'Browser / VM'}
            </Button>
          </nav>
          <RecentConversations
            sessions={conversationSessions}
            sessionId={sessionId}
            user={user}
            teams={teams}
            onSelect={switchSession}
            onCreateRelated={createRelatedConversation}
            onShareAnswer={shareAnswerLink}
            onExport={exportSession}
            onDelete={confirmDeleteSession}
          />
        </div>
        <div className="sidebar-account">
          <Dropdown
            menu={{
              items: [
                { key: 'teams', label: 'Teams' },
                { key: 'memory', label: 'Memory' },
                { key: 'voice', label: 'Voice settings' },
                { key: 'tools', label: 'Tool settings' },
                { key: 'integrations', label: 'Integrations' },
                ...(user.role === 'admin'
                  ? [
                      { key: 'llm', label: 'Administration · AI configuration' },
                      { key: 'users', label: 'Administration · User management' },
                      { key: 'audit', label: 'Audit log' },
                    ]
                  : []),
                { key: 'sign-out', label: 'Sign out', danger: true },
              ],
              onClick: ({ key }) => {
                if (key === 'memory') {
                  setMemoryProfile(activeSession?.profile ?? 'professional');
                  setPage('memory');
                }
                if (key === 'integrations') setIntegrationSettingsOpen(true);
                if (key === 'tools') setToolSettingsOpen(true);
                if (key === 'voice') setSpeechSettingsOpen(true);
                if (key === 'users') setUserManagementOpen(true);
                if (key === 'llm') setLlmAdministrationOpen(true);
                if (key === 'audit') setPage('audit');
                if (key === 'teams') setTeamsOpen(true);
                if (key === 'sign-out') logout();
              },
            }}
            placement="topLeft"
            trigger={['click']}
          >
            <Button
              size="small"
              type="text"
              className="account-menu-trigger"
              aria-label={`Account menu for ${user.email}`}
              title={`${user.email} (${user.role})`}
            >
              <span className="account-menu-label">{user.email}</span>
              <span aria-hidden="true">⌄</span>
            </Button>
          </Dropdown>
        </div>
        {llmAdministrationOpen && user?.role === 'admin' && (
          <LlmAdministration client={client} onClose={() => setLlmAdministrationOpen(false)} />
        )}
        {userManagementOpen && user.role === 'admin' && (
          <UserManagement
            client={client}
            currentUserId={user.id}
            onClose={() => setUserManagementOpen(false)}
            onReauthenticate={logout}
          />
        )}
        {integrationSettingsOpen && (
          <IntegrationSettingsModal
            key={user.id}
            client={client}
            onClose={() => setIntegrationSettingsOpen(false)}
          />
        )}
        {toolSettingsOpen && (
          <ToolSettingsModal
            key={user.id}
            client={client}
            onClose={() => setToolSettingsOpen(false)}
          />
        )}
        {speechSettingsOpen && (
          <SpeechSettingsModal
            key={user.id}
            client={client}
            onClose={() => setSpeechSettingsOpen(false)}
          />
        )}
      </HistorySidebar>
      <HistoryDivider
        collapsed={historyCollapsed}
        widthRatio={historyWidthRatio}
        onToggle={() => setHistoryCollapsed((collapsed) => !collapsed)}
        onResize={(ratio) => {
          setHistoryWidthRatio(ratio);
          setHistoryCollapsed(false);
        }}
      />
      <Layout.Content className="trinity-content">
        <Flex vertical className="workspace-frame">
          <Flex justify="space-between" align="center" gap={8} className="workspace-header">
            {historyCollapsed && (
              <Button
                size="small"
                onClick={newChat}
                aria-label="New conversation"
                title="New conversation"
              >
                ＋
              </Button>
            )}
            <div className="workspace-heading">
              <nav className="mode-tabs" aria-label="Account conversation mode">
                {(['professional', 'companion'] as const).map((value) => (
                  <Button
                    key={value}
                    disabled={
                      creationPending || modeLoading || modeSaving || user?.role === 'viewer'
                    }
                    type="text"
                    aria-pressed={mode === value}
                    onClick={() => void changeAccountMode(value)}
                  >
                    {value === 'professional' ? 'Professional' : 'Companion'}
                  </Button>
                ))}
              </nav>
              {page !== 'conversation' ? (
                <Typography.Text strong>
                  {page.charAt(0).toUpperCase() + page.slice(1)}
                </Typography.Text>
              ) : (
                sessionId &&
                (isMain ? (
                  visibleDate?.sessionId === sessionId &&
                  visibleDate.date && (
                    <time className="active-conversation-title" dateTime={visibleDate.date}>
                      {visibleDate.date}
                    </time>
                  )
                ) : (
                  <span className="active-conversation-title" title={activeTitle}>
                    {activeTitle || 'Untitled conversation'}
                  </span>
                ))
              )}
            </div>
            {sessionId && (
              <Button
                className="header-actions-toggle"
                type="text"
                aria-label="Conversation actions"
                aria-expanded={headerActionsOpen}
                aria-controls="conversation-actions"
                onClick={() => setHeaderActionsOpen((open) => !open)}
              >
                •••
              </Button>
            )}
            <Flex
              id="conversation-actions"
              align="center"
              gap={8}
              wrap
              className={`workspace-controls${headerActionsOpen ? ' workspace-controls-open' : ''}`}
            >
              {activeSession?.scheduledRun && page === 'conversation' && (
                <Button onClick={() => setPage('scheduled')}>Back to Run history</Button>
              )}
              {sessionId && (isMain || activeSession?.scheduledRun) && (
                <Button
                  onClick={() =>
                    void createRelatedConversation(
                      activeSession ?? { sessionId, scope: 'personal' },
                    )
                  }
                >
                  {activeSession?.scheduledRun
                    ? 'Discuss this result'
                    : 'Create related conversation'}
                </Button>
              )}
              {sessionId && page === 'conversation' && activeSession?.workspaceUri && (
                <WorkspaceBrowser
                  key={sessionId}
                  client={client}
                  sessionId={sessionId}
                  workspaceUri={activeSession?.workspaceUri}
                />
              )}
              {activeSession?.workspaceUri && (
                <Tag title={activeSession.workspaceUri}>{workspaceLabel(activeSession, teams)}</Tag>
              )}
              {sessionId && (
                <UsagePanel
                  records={usageRecords}
                  retrievalRecords={retrievalUsageRecords}
                  scope="Session"
                  active={busy}
                  unrecordedTurns={unrecordedTurns}
                />
              )}
              {sessionId && page === 'conversation' && (
                <Button
                  type="text"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Session settings"
                >
                  <span aria-hidden="true">⚙</span>
                  <span className="settings-button-label"> Session settings</span>
                </Button>
              )}
            </Flex>
          </Flex>
          {sessionId && streamStatus?.sessionId === sessionId && (
            <EventStreamNotice
              key={sessionId}
              status={streamStatus.status}
              onRetry={() => openStream(sessionId)}
            />
          )}
          {settingsOpen && sessionId && page === 'conversation' && (
            <SessionSettingsModal
              key={sessionId}
              client={client}
              sessionId={sessionId}
              teams={teams}
              onClose={() => setSettingsOpen(false)}
            />
          )}
          <ApprovalModal
            approval={approval}
            onApprove={() => void onApprove('allowed')}
            onApprovePattern={(prefix) => void onApprove('allowed', prefix)}
            onReject={() => void onApprove('rejected')}
            onStop={() => void onCancelTurn()}
          />
          <Modal
            open={folderPickerOpen}
            title="Choose personal workspace folder"
            onCancel={() => setFolderPickerOpen(false)}
            onOk={() => {
              setWorkspace(
                browsePath ? { scope: 'personal', path: browsePath } : { scope: 'personal' },
              );
              setWorkspaceChosen(true);
              setFolderPickerOpen(false);
            }}
            okText="Use this folder"
            okButtonProps={{ disabled: foldersLoading }}
          >
            <Typography.Paragraph>Your root / {browsePath || '(root)'}</Typography.Paragraph>
            <Button
              size="small"
              disabled={!browsePath || foldersLoading}
              onClick={() => setBrowsePath(browsePath.split('/').slice(0, -1).join('/'))}
            >
              ↑ Parent folder
            </Button>
            <List
              loading={foldersLoading}
              dataSource={folders}
              locale={{ emptyText: 'No subfolders' }}
              renderItem={(folder) => (
                <List.Item>
                  <Button
                    type="link"
                    onClick={() => setBrowsePath(browsePath ? `${browsePath}/${folder}` : folder)}
                  >
                    📁 {folder}
                  </Button>
                </List.Item>
              )}
            />
          </Modal>
          <TeamsModal
            open={teamsOpen}
            onClose={() => setTeamsOpen(false)}
            teams={teams}
            onChanged={() => {
              void refreshTeams();
              void refreshSessions();
            }}
          />
          <Flex justify="flex-end" className="turn-controls">
            {busy || (isMain && queuedPrompts.length > 0) ? (
              <Button size="small" danger onClick={() => void onCancelTurn()}>
                Cancel turn
              </Button>
            ) : null}
          </Flex>
          {chatPanel}
          {page === 'tasks' && (
            <AssistantTasks
              client={client}
              sessions={sessions.filter(
                (session) =>
                  session.profile !== 'companion' &&
                  session.sessionRole !== 'main' &&
                  !session.scheduledRun,
              )}
              onOpen={switchSession}
            />
          )}
          {page === 'history' && <AssistantHistory client={client} onOpen={switchSession} />}
          {page === 'memory' && (
            <>
              <Select
                aria-label="Memory space"
                style={{ width: 220, margin: '24px 28px 0' }}
                value={memoryProfile}
                onChange={setMemoryProfile}
                options={[
                  { value: 'professional', label: 'Professional memory' },
                  { value: 'companion', label: 'Companion memory' },
                ]}
              />
              {memoryProfile === 'companion' ? (
                <CompanionMemory client={client} />
              ) : (
                <AssistantMemory
                  client={client}
                  sessionId={sessionId}
                  onOpenScheduled={() => setPage('scheduled')}
                />
              )}
            </>
          )}

          {page === 'calendar' && (
            <PersonalCalendar
              client={client}
              sessions={sessions}
              onOpen={switchSession}
              onOpenScheduled={() => setPage('scheduled')}
            />
          )}
          {page === 'scheduled' && (
            <ScheduledTasks
              client={client}
              sessions={sessions}
              onOpen={switchSession}
              onOpenCalendar={() => setPage('calendar')}
            />
          )}
          {page === 'computer' && (
            <PersonalComputer
              client={client}
              sessions={sessions}
              userId={user.id}
              mainSessionId={mainSessionId}
              preferredSessionId={sessionId}
              readOnly={user.role === 'viewer'}
            />
          )}
          {page === 'audit' && auditPanel && (
            <section className="audit-page">
              <Typography.Title level={3}>Audit log</Typography.Title>
              {auditPanel}
            </section>
          )}
        </Flex>
      </Layout.Content>
      {page === 'conversation' && (!voiceCall.snapshot.active || voiceCall.minimized) && (
        <XDuCompanion
          sessionId={sessionId}
          state={companionState(
            items,
            busy,
            !!approval,
            voiceCall.snapshot.status,
            voiceCall.snapshot.muted,
          )}
        />
      )}
      <VoiceCallPanel
        call={voiceCall.snapshot}
        sessionId={sessionId}
        companionState={companionState(
          items,
          busy,
          !!approval,
          voiceCall.snapshot.status,
          voiceCall.snapshot.muted,
        )}
        minimized={voiceCall.minimized}
        onMinimize={() => voiceCall.setMinimized(true)}
        onOpen={() => voiceCall.setMinimized(false)}
        onShowText={showVoiceCallText}
        onToggleMute={() => voiceCall.controller.toggleMute()}
        onInterrupt={() => voiceCall.controller.interrupt()}
        onFinishUtterance={() => voiceCall.controller.finishUtterance()}
        onDepthChange={(depth) => voiceCall.controller.setDepth(depth)}
        onRetry={() => voiceCall.controller.start()}
        onEnd={voiceCall.controller.stop}
      />
    </Layout>
  );
}

const RecentConversations = memo(function RecentConversations({
  sessions,
  sessionId,
  user,
  teams,
  onSelect,
  onCreateRelated,
  onShareAnswer,
  onExport,
  onDelete,
}: {
  sessions: SessionSummary[];
  sessionId: string | null;
  user: MeUser;
  teams: TeamView[];
  onSelect: (id: string) => void;
  onCreateRelated: (session: SessionSummary) => Promise<void>;
  onShareAnswer: (session: SessionSummary) => Promise<void>;
  onExport: (id: string) => Promise<void>;
  onDelete: (id: string) => void;
}): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const matching = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    return search
      ? sessions.filter((session) =>
          (session.title || 'Untitled conversation').toLocaleLowerCase().includes(search),
        )
      : sessions;
  }, [sessions, query]);
  return (
    <section
      className="sidebar-conversations"
      aria-label={expanded ? 'Conversations' : 'Recent conversations'}
    >
      <h2 className="sider-section-label">{expanded ? 'Conversations' : 'Recent'}</h2>
      {expanded && (
        <Input
          className="sidebar-conversation-search"
          aria-label="Search conversations"
          placeholder="Search conversations"
          allowClear
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <List
        id="sidebar-conversation-list"
        size="small"
        dataSource={expanded ? matching : sessions.slice(0, 12)}
        locale={{ emptyText: query.trim() ? 'No matching conversations' : 'No conversations yet' }}
        renderItem={(s) => (
          <List.Item
            onClick={() => onSelect(s.sessionId)}
            className={`history-item${s.sessionId === sessionId ? ' active' : ''}`}
            actions={[
              <Dropdown
                key="actions"
                trigger={['click']}
                menu={{
                  items: [
                    { key: 'related', label: 'Create related conversation' },
                    { key: 'share', label: 'Share answer link' },
                    { key: 'export', label: 'Export JSON' },
                    {
                      key: 'delete',
                      label: 'Delete',
                      danger: true,
                      disabled:
                        s.sessionRole === 'main' ||
                        user.role === 'viewer' ||
                        (user.role !== 'admin' && s.userId !== user.id),
                    },
                  ],
                  onClick: ({ key, domEvent }) => {
                    domEvent.stopPropagation();
                    if (key === 'related') void onCreateRelated(s);
                    if (key === 'share') void onShareAnswer(s);
                    if (key === 'export') void onExport(s.sessionId);
                    if (key === 'delete') onDelete(s.sessionId);
                  },
                }}
              >
                <Button
                  size="small"
                  type="text"
                  aria-label={`Actions for ${s.title || 'untitled conversation'}`}
                  onClick={(event) => event.stopPropagation()}
                >
                  ⋯
                </Button>
              </Dropdown>,
            ]}
          >
            <List.Item.Meta
              title={
                <Button
                  type="text"
                  className="history-title"
                  aria-current={s.sessionId === sessionId ? 'true' : undefined}
                  title={s.title || 'Untitled conversation'}
                >
                  {s.title || 'Untitled conversation'}
                </Button>
              }
              description={
                <Flex gap={8} align="center">
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {new Date(s.createdAt).toLocaleString()}
                  </Typography.Text>
                  <Tag
                    title={workspaceLabel(s, teams)}
                    style={{ fontSize: 11, lineHeight: '14px' }}
                  >
                    {s.profile === 'companion'
                      ? 'Companion'
                      : `Professional · ${s.taskState?.replaceAll('_', ' ') ?? 'draft'}`}
                  </Tag>
                </Flex>
              }
            />
          </List.Item>
        )}
      />
      {(expanded || sessions.length > 12) && (
        <Button
          className="sidebar-conversations-toggle"
          type="text"
          aria-expanded={expanded}
          aria-controls="sidebar-conversation-list"
          onClick={(event) => {
            setExpanded(!expanded);
            setQuery('');
            event.currentTarget.closest('section')?.scrollIntoView({ block: 'start' });
          }}
        >
          {expanded ? 'Show recent' : `All conversations (${sessions.length})`}
        </Button>
      )}
    </section>
  );
});

const bubbleRoles = {
  user: { placement: 'end' as const },
  assistant: { placement: 'start' as const },
  date: { placement: 'start' as const, variant: 'borderless' as const },
};

type ChatBubbleContent = { item: ChatItem; prompt?: ChatItem; editable: boolean; date?: string };

function renderChatMessage({ item, prompt, editable, date }: ChatBubbleContent): ReactElement {
  if (date)
    return (
      <div className="chat-date-separator" role="separator" aria-label={date}>
        <time dateTime={date}>{date}</time>
      </div>
    );
  return <ChatMessageContent item={item} prompt={prompt} editable={editable} />;
}

const BrowserSessionContext = createContext<string | null>(null);
const MessageControlContext = createContext<{
  sessionId: string | null;
  busy: boolean;
  onEvent?: (event: ServerEvent) => void;
}>({ sessionId: null, busy: false });

const ChatTranscript = memo(function ChatTranscript({
  items,
  sessionId = null,
  busy = false,
  onEvent,
  canAmendLast = true,
  groupDates = false,
  onVisibleDate,
}: {
  items: ChatItem[];
  sessionId?: string | null;
  busy?: boolean;
  onEvent?: (event: ServerEvent) => void;
  canAmendLast?: boolean;
  groupDates?: boolean;
  onVisibleDate?: (value: { sessionId: string; date: string }) => void;
}): ReactElement {
  const transcriptRef = useRef<HTMLDivElement>(null);
  const controlContext = useMemo(() => ({ sessionId, busy, onEvent }), [sessionId, busy, onEvent]);
  const timezone = useHistoryTimezone();
  const bubbleItems = useMemo(() => {
    const dates = groupDates ? chatDateHeadings(items, timezone) : new Map<string, string>();
    const lastUser = [...items].reverse().find((item) => item.role === 'user');
    const response = lastUser ? items[items.indexOf(lastUser) + 1] : undefined;
    let prompt: ChatItem | undefined;
    return items.flatMap((item) => {
      if (item.role === 'user') prompt = item;
      return item.removed
        ? []
        : [
            ...(dates.has(item.key)
              ? [
                  {
                    key: `date-${item.key}`,
                    role: 'date',
                    className: 'chat-date-row',
                    content: { item, editable: false, date: dates.get(item.key) },
                    messageRender: renderChatMessage,
                  },
                ]
              : []),
            {
              key: item.key,
              role: item.role,
              content: {
                item,
                prompt,
                editable:
                  canAmendLast &&
                  item === lastUser &&
                  (!response?.final || !!response.error || !!response.stopped),
              },
              messageRender: renderChatMessage,
            },
          ];
    });
  }, [items, canAmendLast, groupDates, timezone]);
  useEffect(() => {
    const transcript = transcriptRef.current;
    if (!groupDates || !sessionId || !onVisibleDate || !transcript) return;
    let frame: number | undefined;
    const update = (): void => {
      frame = undefined;
      const markers = Array.from(
        transcript.querySelectorAll<HTMLTimeElement>('.chat-date-separator time'),
      );
      const scroller = transcript.querySelector('.ant-bubble-list');
      const top = Math.max(0, (scroller ?? transcript).getBoundingClientRect().top);
      let date = markers[0]?.dateTime ?? '';
      for (const marker of markers) {
        if (marker.getBoundingClientRect().top > top + 24) break;
        date = marker.dateTime;
      }
      onVisibleDate({ sessionId, date });
    };
    const schedule = (): void => {
      if (frame === undefined) frame = requestAnimationFrame(update);
    };
    update();
    document.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(transcript);
    return () => {
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [bubbleItems, groupDates, sessionId, onVisibleDate]);
  return (
    <BrowserSessionContext.Provider value={sessionId}>
      <MessageControlContext.Provider value={controlContext}>
        <div className="chat-transcript" ref={transcriptRef}>
          <Bubble.List className="chat-messages" items={bubbleItems} roles={bubbleRoles} />
        </div>
      </MessageControlContext.Provider>
    </BrowserSessionContext.Provider>
  );
});

const ChatMessageContent = memo(function ChatMessageContent({
  item,
  prompt,
  editable,
}: {
  item: ChatItem;
  prompt?: ChatItem;
  editable: boolean;
}): ReactElement {
  const controls = useContext(MessageControlContext);
  if (item.role === 'assistant')
    return <AssistantContent item={item} content={item.content} prompt={prompt} />;
  return (
    <div>
      <div className="user-message-heading">
        <span>You</span>
        <MessageTimestamp at={item.at} />
      </div>
      {item.supplements?.map((input) => (
        <div key={input.inputId} role="status">
          <Typography.Text type="secondary">
            {input.state === 'waiting'
              ? 'Waiting for current operation'
              : input.state === 'applied'
                ? 'Included in current task'
                : 'Task ended before inclusion'}
          </Typography.Text>
          <div>{input.text}</div>
        </div>
      ))}
      {item.content.length > 0 && (
        <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 8 }}>
          {item.content}
        </Typography.Paragraph>
      )}
      <AttachmentList attachments={item.attachments} />
      <MessageControls
        client={client}
        {...controls}
        item={item}
        prompt={prompt}
        editable={editable}
      />
    </div>
  );
});

/** Markdown-rendered assistant bubble: streaming deltas + tool calls below. */
const EMPTY_USAGE: ModelUsage[] = [];
const EMPTY_WEB_RESEARCH_USAGE: WebResearchUsage[] = [];

function normalizeMarkdownTableHeadings(markdown: string): string {
  const lines = markdown.split('\n');
  const separatorRow = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;

  for (let index = 0; index < lines.length - 1; index += 1) {
    const headingAndHeader = /^(\s{0,3}#{1,6}[ \t]+[^|]+?)\s*(\|.+)$/.exec(lines[index]!);
    if (!headingAndHeader || !separatorRow.test(lines[index + 1]!)) continue;

    lines[index] = headingAndHeader[1]!.trimEnd();
    lines.splice(index + 1, 0, '', headingAndHeader[2]!);
    index += 2;
  }

  return lines.join('\n');
}

// The TTS backend serializes GPU generation. Starting another message's audio
// therefore cancels the current browser stream instead of queueing behind it.
let stopActiveSpeech: (() => void) | null = null;

function AssistantContent({
  item,
  content,
  prompt,
}: {
  item: ChatItem;
  content: string;
  prompt?: ChatItem;
}): ReactElement {
  const browserSessionId = useContext(BrowserSessionContext);
  const controls = useContext(MessageControlContext);
  const { message } = AntdApp.useApp();
  const browserTools = item.tools.filter((tool) => /^(?:Browser · |browser\()/.test(tool.title));

  // Voice output (docs/design.md §10): stream the reply through the TTS
  // proxy and play token-decoded PCM chunks as they arrive.
  const [speechState, setSpeechState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const pcmPlayerRef = useRef<PcmPlayer | null>(null);
  const synthesisAbortRef = useRef<AbortController | null>(null);

  const stopSpeech = useCallback(() => {
    const wasActive = stopActiveSpeech === stopSpeech;
    if (wasActive) stopActiveSpeech = null;
    synthesisAbortRef.current?.abort();
    synthesisAbortRef.current = null;
    pcmPlayerRef.current?.stop();
    pcmPlayerRef.current = null;
    setSpeechState('idle');
    if (wasActive && browserSessionId)
      publishResponseSpeech({ sessionId: browserSessionId, phase: 'stopped' });
  }, [browserSessionId]);

  useEffect(() => stopSpeech, [stopSpeech]);

  const toggleSpeech = useCallback(async () => {
    if (speechState !== 'idle') {
      stopSpeech();
      return;
    }
    stopActiveSpeech?.();
    stopActiveSpeech = stopSpeech;
    setSpeechState('loading');
    const abort = new AbortController();
    synthesisAbortRef.current = abort;
    // Create/resume audio inside the click gesture. Deferring this until after
    // fetch() can leave Chrome's AudioContext suspended with no audible output.
    const player = new PcmPlayer(24_000, () => {
      if (abort.signal.aborted) return;
      stopSpeech();
      if (browserSessionId) publishResponseSpeech({ sessionId: browserSessionId, phase: 'ended' });
    });
    pcmPlayerRef.current = player;
    try {
      await player.resume();
      const { sampleRate, stream } = await openSpeechSynthesisStream(
        markdownToSpeechText(content),
        abort.signal,
      );
      if (abort.signal.aborted) return;
      if (sampleRate !== player.sampleRate) {
        throw new Error(`Unsupported speech sample rate (${sampleRate} Hz).`);
      }
      setSpeechState('playing');
      const reader = stream.getReader();
      let started = false;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (abort.signal.aborted) {
            await reader.cancel();
            return;
          }
          if (value.length && !started) {
            started = true;
            if (browserSessionId)
              publishResponseSpeech({ sessionId: browserSessionId, phase: 'playing' });
          }
          player.append(value);
        }
        player.finish();
      } finally {
        reader.releaseLock();
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        stopSpeech();
        message.error(error instanceof Error ? error.message : 'Speech synthesis failed.');
      }
    }
  }, [speechState, content, message, stopSpeech, browserSessionId]);

  const openWorkspacePath = (path: string): void => {
    if (!browserSessionId) return;
    const selected = item.artifactVersions?.find((file) => file.path === path);
    if (selected?.artifactId) openWorkspaceArtifact(browserSessionId, path, selected.artifactId);
    else openWorkspaceDocument(browserSessionId, path, selected?.version);
  };

  return (
    <article className="assistant-response" aria-label="Trinity response">
      <div className="response-heading">
        <span className="response-author">Trinity</span>
        <MessageTimestamp at={item.at} />
      </div>
      <TurnProgress item={item} />
      {browserSessionId && browserTools.length > 0 && (
        <BrowserActivity
          client={client}
          sessionId={browserSessionId}
          running={
            !item.final &&
            !item.stopped &&
            !item.error &&
            browserTools.some((tool) => tool.status === 'in_progress')
          }
        />
      )}
      {content.length > 0 && (
        <div className="md" style={{ marginBottom: 8 }}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              a: ({ href, children, ...props }) => {
                const path = workspaceLinkPath(href, item.citationList);
                return path && browserSessionId ? (
                  <a
                    {...props}
                    href={href}
                    onClick={(event) => {
                      event.preventDefault();
                      openWorkspacePath(path);
                    }}
                  >
                    {children}
                  </a>
                ) : (
                  <a {...props} href={href} target="_blank" rel="noreferrer">
                    {children}
                  </a>
                );
              },
              table: ({ children }) => (
                <div className="md-table-scroll">
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {normalizeMarkdownTableHeadings(content)}
          </ReactMarkdown>
          {item.streaming ? '▋' : ''}
        </div>
      )}
      {!item.streaming && content.trim() && (
        <div className="message-audio-actions">
          <Button
            size="small"
            type="text"
            icon={speechState === 'idle' ? <CaretRightOutlined /> : <StopOutlined />}
            onClick={() => void toggleSpeech()}
            aria-label={speechState === 'idle' ? 'Speak this response' : 'Stop speaking'}
          >
            {speechState === 'idle'
              ? 'Play'
              : speechState === 'loading'
                ? 'Loading voice…'
                : 'Stop'}
          </Button>
        </div>
      )}
      {browserSessionId && !!item.artifacts?.length && (
        <Flex gap={8} wrap style={{ marginBottom: 8 }}>
          {item.artifacts.map((path) => (
            <Button
              key={path}
              type="link"
              icon={<FileOutlined />}
              onClick={() => openWorkspacePath(path)}
            >
              {path}
            </Button>
          ))}
        </Flex>
      )}
      <AttachmentList attachments={item.attachments} document={item.document} />
      {(item.tools.length > 0 ||
        !!item.activity?.length ||
        !!item.usage?.length ||
        !!item.webResearchUsage?.length) && (
        <details className="turn-activity">
          <summary>
            Execution details · {item.activity?.length ?? 0} updates · {item.tools.length} tools
            {' · '}Time spent{' '}
            {formatExecutionTime([
              ...item.tools.map((tool) => tool.durationMs),
              ...(item.usage ?? []).map((usage) => usage.durationMs),
            ])}
          </summary>
          {!!item.activity?.length && (
            <ol className="turn-progress">
              {item.activity.map((entry, index) => (
                <li key={index}>
                  <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>
                    {entry.content}
                  </Typography.Paragraph>
                </li>
              ))}
            </ol>
          )}
          <Collapse
            size="small"
            items={item.tools.map((tool) => ({
              key: tool.toolCallId,
              label: `${tool.status === 'in_progress' ? '⏳' : tool.status === 'failed' ? '❌' : '✅'} ${tool.title} · ${formatExecutionTime([tool.durationMs])}`,
              children: <ToolResultContent content={tool.content ?? ''} />,
            }))}
          />
          {!!item.usage?.length && (
            <ul className="execution-model-times">
              {item.usage.map((usage) => (
                <li key={usage.requestId}>
                  {usage.model} · {formatExecutionTime([usage.durationMs])}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {!item.streaming && (
        <AnswerCitationList
          onOpenWorkspace={
            browserSessionId ? (path) => openWorkspaceDocument(browserSessionId, path) : undefined
          }
          citations={item.citationList}
          renderImage={renderEvidenceImage}
        />
      )}
      {item.recall && <MemoryContextDisclosure receipt={item.recall} />}
      <UsagePanel
        records={item.usage ?? EMPTY_USAGE}
        retrievalRecords={item.webResearchUsage ?? EMPTY_WEB_RESEARCH_USAGE}
        scope="Turn"
        active={item.streaming}
      />
      <MessageControls client={client} {...controls} item={item} prompt={prompt} editable={false} />
    </article>
  );
}

function formatExecutionTime(values: Array<number | undefined>): string {
  if (values.every((value) => value === undefined)) return '—';
  const totalMs = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  if (totalMs < 1000) return `${Math.round(totalMs)} ms`;
  return `${(totalMs / 1000).toFixed(1)} s`;
}

/** M4: renders message attachments — images inline, files as links. */
function renderEvidenceImage(uri: string): ReactElement {
  return <AttachmentItem attachment={{ kind: 'image', uri, mimeType: 'image/png' }} size={480} />;
}

function AttachmentList({
  attachments,
  document,
}: {
  attachments: AttachmentView[];
  document?: ReplyDocument;
}) {
  if (attachments.length === 0 && !document) return null;
  return (
    <Flex gap={8} wrap style={{ marginBottom: 8 }}>
      {document && <ReplyDocumentDownload report={document} />}
      {attachments.map((att) => (
        <AttachmentItem key={att.uri} attachment={att} />
      ))}
    </Flex>
  );
}

function ReplyDocumentDownload({ report }: { report: ReplyDocument }): ReactElement {
  return (
    <Button
      type="link"
      onClick={() => {
        const html = report.filename.endsWith('.html');
        const content = renderReplyDocument(report);
        const url = URL.createObjectURL(
          new Blob([content], {
            type: html ? 'text/html;charset=utf-8' : 'text/markdown;charset=utf-8',
          }),
        );
        const link = window.document.createElement('a');
        link.href = url;
        link.download = report.filename;
        link.click();
        requestAnimationFrame(() => URL.revokeObjectURL(url));
      }}
    >
      {report.filename}
    </Button>
  );
}

function AttachmentItem({
  attachment,
  size = 80,
}: {
  attachment: AttachmentView;
  size?: number;
}): ReactElement {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setFailed(false);
    setUrl(null);
    if (attachment.uri.startsWith('blob:') && !attachment.uri.startsWith('blob://')) {
      setUrl(attachment.uri);
      return () => controller.abort();
    }
    void client
      .fetchBlob(attachment.uri, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.uri]);

  if (!url) {
    return (
      <Typography.Text type={failed ? 'danger' : 'secondary'}>
        {failed ? 'Attachment unavailable' : 'Loading attachment…'}
      </Typography.Text>
    );
  }

  if (attachment.kind === 'image') {
    return (
      <Image
        src={url}
        alt={attachment.mimeType ?? 'Uploaded image'}
        width={size}
        height={size}
        style={{ objectFit: 'cover', borderRadius: 8 }}
        preview={{ src: url }}
      />
    );
  }

  return (
    <a href={url} target="_blank" rel="noreferrer">
      📄 {attachment.mimeType ?? 'document'}
    </a>
  );
}

/** M3: antd Modal bound to a pending approval request (docs/design.md §11.5). */
function ApprovalModal({
  approval,
  onApprove,
  onReject,
  onStop,
  onApprovePattern,
}: {
  approval: PendingApproval | null;
  onApprove: () => void;
  onReject: () => void;
  onStop: () => void;
  onApprovePattern: (prefix: string[]) => void;
}) {
  const [pattern, setPattern] = useState('');
  useEffect(() => {
    let command = '';
    try {
      command = (JSON.parse(approval?.argsPreview ?? '{}') as { command?: string }).command ?? '';
    } catch {
      command = '';
    }
    setPattern(command.trim().split(/\s+/)[0] ?? '');
  }, [approval?.approvalId, approval?.argsPreview]);
  let consequence = approval?.argsPreview ?? '';
  try {
    const details = JSON.parse(consequence) as { summary?: unknown };
    if (typeof details.summary === 'string') consequence = details.summary;
  } catch {
    // Legacy previews and named browser consequences are plain text.
  }
  const prefix = pattern.trim().split(/\s+/).filter(Boolean);
  const valid = prefix.length > 0 && prefix.every((word) => /^[a-zA-Z0-9_./:@=+-]+$/.test(word));
  return (
    <Modal
      open={approval !== null}
      title={`Approval required: ${approval?.toolName ?? ''}`}
      okText="Allow once"
      cancelText="Reject"
      onOk={onApprove}
      onCancel={onReject}
      maskClosable={false}
      keyboard={false}
      footer={(_, { OkBtn, CancelBtn }) => (
        <>
          <Button onClick={onStop}>Stop task</Button>
          {approval?.toolName === 'bash' && (
            <Button disabled={!valid} onClick={() => onApprovePattern(prefix)}>
              Allow pattern for conversation
            </Button>
          )}
          <CancelBtn />
          <OkBtn />
        </>
      )}
    >
      {approval?.toolName === 'bash' && (
        <>
          <Typography.Paragraph>
            Allow commands starting with this executable and arguments for this conversation:
          </Typography.Paragraph>
          <Input
            aria-label="Command prefix"
            value={pattern}
            onChange={(event) => setPattern(event.target.value)}
          />
        </>
      )}
      <Typography.Paragraph>{consequence}</Typography.Paragraph>
      <Typography.Text code style={{ whiteSpace: 'pre-wrap', display: 'block' }}>
        {approval?.title ?? ''}
      </Typography.Text>
      <Typography.Paragraph
        type="secondary"
        style={{ whiteSpace: 'pre-wrap', maxHeight: 200, overflowY: 'auto', marginTop: 8 }}
      >
        {approval?.argsPreview ?? ''}
      </Typography.Paragraph>
    </Modal>
  );
}

/** Team management: create teams, see members, add members by email. */
function TeamsModal({
  open,
  onClose,
  teams,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  teams: TeamView[];
  onChanged: () => void;
}) {
  const { message } = AntdApp.useApp();
  const [newTeam, setNewTeam] = useState('');
  const [memberEmails, setMemberEmails] = useState<Record<string, string>>({});

  const createTeam = async () => {
    const name = newTeam.trim();
    if (!name) return;
    try {
      await client.createTeam(name);
      setNewTeam('');
      onChanged();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const addMember = async (teamId: string) => {
    const email = (memberEmails[teamId] ?? '').trim();
    if (!email) return;
    try {
      await client.addTeamMember(teamId, email);
      setMemberEmails((prev) => ({ ...prev, [teamId]: '' }));
      onChanged();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Modal open={open} title="Teams & shared workspaces" footer={null} onCancel={onClose}>
      <Flex vertical gap={12}>
        <Flex gap={8}>
          <Input
            placeholder="New team name"
            value={newTeam}
            onChange={(e) => setNewTeam(e.target.value)}
            onPressEnter={() => void createTeam()}
          />
          <Button type="primary" onClick={() => void createTeam()}>
            Create
          </Button>
        </Flex>
        {teams.length === 0 && (
          <Typography.Text type="secondary">
            Create a team to share a workspace, then invite members by email.
          </Typography.Text>
        )}
        {teams.map((t) => (
          <div key={t.teamId}>
            <Typography.Text strong>{t.name}</Typography.Text>
            <div style={{ marginBlock: 4 }}>
              {t.members.map((m) => (
                <Tag key={m.userId}>
                  {m.email} · {m.role}
                </Tag>
              ))}
            </div>
            <Flex gap={8}>
              <Input
                placeholder="member@example.com"
                value={memberEmails[t.teamId] ?? ''}
                onChange={(e) =>
                  setMemberEmails((prev) => ({ ...prev, [t.teamId]: e.target.value }))
                }
                onPressEnter={() => void addMember(t.teamId)}
              />
              <Button onClick={() => void addMember(t.teamId)}>Add member</Button>
            </Flex>
          </div>
        ))}
      </Flex>
    </Modal>
  );
}

/** Admin audit viewer (docs/design.md §13): paginated antd Table over /api/audit. */
function AuditTable() {
  const { message } = AntdApp.useApp();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);

  const load = useCallback(
    async (p: number) => {
      setLoading(true);
      try {
        const result = await client.queryAudit({ limit: 20, offset: (p - 1) * 20 });
        setRows(result.records as AuditRow[]);
        setTotal(result.total);
        setPage(p);
      } catch (err) {
        message.error(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [message],
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  return (
    <div style={{ flex: 1, overflowY: 'auto', paddingBlock: 16 }}>
      <Table<AuditRow>
        size="small"
        rowKey="id"
        scroll={{ x: 800 }}
        loading={loading}
        dataSource={rows}
        pagination={{
          current: page,
          total,
          pageSize: 20,
          onChange: (p) => void load(p),
        }}
        columns={[
          { title: 'Time', dataIndex: 'at', render: (v: string) => new Date(v).toLocaleString() },
          { title: 'User', dataIndex: 'userId' },
          { title: 'Action', dataIndex: 'action' },
          { title: 'Target', dataIndex: 'target' },
          {
            title: 'Result',
            dataIndex: 'result',
            render: (v: string) =>
              v === 'ok' ? '✅ ok' : v === 'denied' ? '⛔ denied' : `❌ ${v}`,
          },
          {
            title: 'Session',
            dataIndex: 'sessionId',
            render: (v?: string) => v?.slice(0, 8) ?? '',
          },
        ]}
      />
    </div>
  );
}
