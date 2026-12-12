import { defaultCalendarPreferences } from '@trinity-harness/shared';
// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmModelsResponse, TimelinePage, ServerEvent } from '@trinity-harness/shared';
import type { EventStreamStatus } from '@trinity-harness/client-acp';

import App from '../src/App';
import type { UseVoiceCallOptions } from '../src/use-voice-call';
import type * as VoiceCallModule from '../src/use-voice-call';

const fake = vi.hoisted(() => ({
  accountProfile: 'professional' as 'professional' | 'companion',
  setConversationPreferences: vi.fn(async (value: { profile: 'professional' | 'companion' }) => {
    fake.accountProfile = value.profile;
    return value;
  }),
  voiceOptions: undefined as UseVoiceCallOptions | undefined,
  onEvent: undefined as ((event: ServerEvent) => void) | undefined,
  onConnectionState: undefined as ((status: EventStreamStatus) => void) | undefined,
  onStreamError: undefined as ((error: unknown) => void) | undefined,
  markdown: vi.fn(),
  getLlmModels: vi.fn<() => Promise<LlmModelsResponse>>(),
  setLlmSessionSettings: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  getTimeline: vi.fn<() => Promise<TimelinePage>>(),
  createSession: vi.fn<(...args: unknown[]) => Promise<string>>(async () => 'new-session'),
  uploadAttachment: vi.fn(async () => ({
    uri: 'blob://uploaded',
    mimeType: 'text/plain',
    size: 4,
    workspacePath: 'uploads/source.ts',
  })),
  sendPrompt: vi.fn(async () => undefined),
  shareBack: vi.fn(async () => undefined),
  reviseMessage: vi.fn(async () => undefined),
  removeMessage: vi.fn(async () => undefined),
  stopAndWait: vi.fn(async () => undefined),
  respondApproval: vi.fn(async () => undefined),
  cancelTurn: vi.fn(async () => ({ ok: true as const, alreadyStopped: false })),
  getBrowserPreview: vi.fn(async () => ({ state: 'unavailable' as const })),
  getEnvironment: vi.fn(async () => ({ available: false, environment: null })),
  getSessionSettings: vi.fn(async (sessionId: string) => ({
    sessionId,
    title: 'Conversation 0',
    kind: 'work' as const,
    workspaceUri: '/workspace/user',
    scope: 'personal' as const,
    policy: 'workspace-write',
    canChangePolicy: true,
    userId: 'user',
    createdAt: '2026-10-08T00:00:00Z',
  })),
}));

vi.mock('../src/use-voice-call', async (importOriginal) => {
  const original = await importOriginal<typeof VoiceCallModule>();
  return {
    ...original,
    useVoiceCall(options: UseVoiceCallOptions) {
      fake.voiceOptions = options;
      return original.useVoiceCall(options);
    },
  };
});

vi.mock('react-markdown', () => ({
  default: ({ children }: { children: string }) => {
    fake.markdown(children);
    return createElement('div', null, children);
  },
}));

vi.mock('@trinity-harness/client-acp', () => ({
  AcpClient: class {
    listSessions = async () =>
      Array.from({ length: 30 }, (_, index) => ({
        sessionId: `s${index}`,
        kind: index === 0 ? 'work' : undefined,
        sessionRole: index === 0 ? 'task' : undefined,
        title: `Conversation ${index}`,
        userId: 'user',
        createdAt: '2026-10-08T00:00:00Z',
        workspaceUri: '/workspace/user',
        scope: 'personal',
      }));
    getConversationPreferences = async () => ({ profile: fake.accountProfile });
    setConversationPreferences = fake.setConversationPreferences;
    getHistoryPreferences = async () => null;
    setHistoryPreferences = async (value: { timezone: string }) => value;
    listTeams = async () => [];
    getSchedules = async () => ({ available: false, schedules: [] });
    getInbox = async () => ({ available: false, items: [] });
    getCalendar = async () => ({
      available: false,
      items: [],
      reminders: [],
      preferences: defaultCalendarPreferences,
      pushAvailable: false,
      pushPublicKey: null,
    });
    getBrowserPreview = fake.getBrowserPreview;
    getEnvironment = fake.getEnvironment;
    getLlmProfiles = async () => ({ available: false, profiles: [] });
    getLlmModels = fake.getLlmModels;
    setLlmSessionSettings = fake.setLlmSessionSettings;
    getLlmSessionSettings = async () => ({ expectedLastSeq: 0, settings: null });
    getSessionSettings = fake.getSessionSettings;
    getWebResearchSessionPreference = async () => ({
      expectedLastSeq: 0,
      preference: 'inherit' as const,
      accountDefault: 'browser' as const,
      effective: 'browser' as const,
      apiAvailable: false,
      unavailableReason: null,
    });
    setWebResearchSessionPreference = async () => ({
      expectedLastSeq: 0,
      preference: 'inherit' as const,
      accountDefault: 'browser' as const,
      effective: 'browser' as const,
      apiAvailable: false,
      unavailableReason: null,
    });
    createSession = fake.createSession;
    ensureMainChat = async (profile = 'professional') =>
      profile === 'companion' ? 'companion-main' : 'main-session';
    getTimeline = fake.getTimeline;
    uploadAttachment = fake.uploadAttachment;
    sendPrompt = fake.sendPrompt;
    shareBack = fake.shareBack;
    reviseMessage = fake.reviseMessage;
    removeMessage = fake.removeMessage;
    messageDeliveries = async () => [];
    capabilityRequests = async () => [];
    stopAndWait = fake.stopAndWait;
    cancelTurn = fake.cancelTurn;
    respondApproval = fake.respondApproval;
    openEventStream(
      _id: string,
      handlers: {
        onEvent: (event: ServerEvent) => void;
        onConnectionState?: (status: EventStreamStatus) => void;
        onError?: (error: unknown) => void;
      },
    ) {
      fake.onEvent = handlers.onEvent;
      fake.onConnectionState = handlers.onConnectionState;
      fake.onStreamError = handlers.onError;
      handlers.onConnectionState?.({ state: 'connecting' });
      return { close: () => undefined };
    }
    queryAudit = async () => ({ records: [], total: 0 });
  },
}));

let container: HTMLDivElement;
let root: Root;
let dateRender: ReturnType<typeof vi.spyOn>;
let clipboardDescriptor: PropertyDescriptor | undefined;

async function type(textarea: HTMLTextAreaElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(textarea, value);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(element: Element | null): Promise<void> {
  expect(element).not.toBeNull();
  await act(async () => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function emit(event: ServerEvent): Promise<void> {
  await act(async () => fake.onEvent?.(event));
}

beforeEach(async () => {
  fake.accountProfile = 'professional';
  fake.setConversationPreferences.mockClear();
  clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-08T06:00:00Z'));
  // Plain HTTP LAN origins expose getRandomValues but not randomUUID.
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener: () => undefined,
    removeListener: () => undefined,
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            user: { id: 'user', email: 'user@example.com', role: 'admin' },
          }),
        ),
    ),
  );
  // jsdom does not implement pseudo-element computed styles or scrolling.
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => computedStyle(element));
  Element.prototype.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  sessionStorage.setItem('trinity.token', 'test-token');
  dateRender = vi.spyOn(Date.prototype, 'toLocaleString').mockReturnValue('Oct 8');
  fake.getTimeline.mockReset().mockResolvedValue({ events: [], lastSeq: 0, nextBefore: null });
  fake.onEvent = undefined;
  fake.markdown.mockClear();
  fake.getLlmModels.mockReset().mockResolvedValue({
    available: false,
    models: [],
    defaultModel: null,
    canTune: false,
  });
  fake.setLlmSessionSettings.mockReset().mockResolvedValue(undefined);
  fake.createSession.mockReset().mockResolvedValue('new-session');
  fake.uploadAttachment.mockClear();
  fake.sendPrompt.mockClear();
  fake.shareBack.mockClear();
  fake.reviseMessage.mockReset().mockResolvedValue(undefined);
  fake.removeMessage.mockReset().mockResolvedValue(undefined);
  fake.stopAndWait.mockReset().mockResolvedValue(undefined);
  fake.cancelTurn.mockClear();
  fake.getBrowserPreview.mockClear();
  fake.getEnvironment.mockClear();
  fake.getSessionSettings.mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(createElement(AntdApp, null, createElement(App))));
  await click(container.querySelector('.new-chat-button'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('chat typing and streaming performance', () => {
  it('browses and searches all conversation shortcuts without replacing the composer draft', async () => {
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep my draft while browsing');
    expect(container.querySelectorAll('.history-item')).toHaveLength(12);
    const navigation = container.querySelector('.sidebar-navigation')!;
    const scroll = container.querySelector('.sidebar-scroll')!;
    expect(scroll.contains(navigation)).toBe(true);
    expect(scroll.contains(container.querySelector('.sidebar-conversations'))).toBe(true);
    expect(scroll.contains(container.querySelector('.sidebar-account'))).toBe(false);
    await click(container.querySelector('.sidebar-conversations-toggle'));
    expect(container.querySelectorAll('.history-item')).toHaveLength(30);
    const search = container.querySelector('input[aria-label="Search conversations"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        'Conversation 29',
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelectorAll('.history-item')).toHaveLength(1);
    expect(container.querySelector('.history-item')?.textContent).toContain('Conversation 29');
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep my draft while browsing');
    await click(container.querySelector('.sidebar-conversations-toggle'));
    expect(container.querySelectorAll('.history-item')).toHaveLength(12);
    expect(container.querySelector('input[aria-label="Search conversations"]')).toBeNull();
  });

  it('shows one reconnect notice, clears it on recovery, and preserves drafts, focus and history', async () => {
    await click(container.querySelector('.history-item'));
    await emit({
      type: 'message/committed',
      sessionId: 's0',
      message: { role: 'assistant', content: 'Existing answer' },
    });
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep my draft');
    composer.focus();
    const answer = container.querySelector('.chat-messages');
    const interrupted = {
      state: 'reconnecting' as const,
      since: Date.now(),
      retryCount: 1,
      disconnectedForMs: 0,
      readyState: 0,
    };
    await act(async () => fake.onConnectionState?.(interrupted));
    await act(async () => fake.onConnectionState?.(interrupted));
    expect(container.querySelectorAll('[aria-label="Live update connection"]')).toHaveLength(1);
    expect(container.textContent).toContain('Connection interrupted—reconnecting');
    expect(document.body.textContent).not.toContain('[object Event]');
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep my draft');
    expect(document.activeElement).toBe(composer);
    expect(container.querySelector('.chat-messages')).toBe(answer);
    await act(async () => fake.onConnectionState?.({ state: 'open' }));
    expect(container.querySelector('[aria-label="Live update connection"]')).toBeNull();
    expect(container.textContent).toContain('Existing answer');
    const oldState = fake.onConnectionState;
    const oldError = fake.onStreamError;
    await click(container.querySelectorAll('.history-item')[1]);
    await act(async () => {
      oldState?.(interrupted);
      oldError?.(new Error('stale error'));
    });
    expect(container.querySelector('[aria-label="Live update connection"]')).toBeNull();
    expect(document.body.textContent).not.toContain('A live update could not be processed');
    await act(async () => fake.onStreamError?.(new Error('payload with private data')));
    expect(document.body.textContent).toContain('A live update could not be processed');
    expect(document.body.textContent).not.toContain('payload with private data');
    expect(container.querySelector('[aria-label="Live update connection"]')).toBeNull();
  });

  it.each([
    ['page.html', 'text/html'],
    ['data.json', 'application/json'],
    ['README.md', ''],
    ['style.css', 'text/css'],
    ['source.ts', 'video/mp2t'],
  ])('stages and sends %s as a text file', async (filename, mimeType) => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL(): string {
          return 'blob:staged-source';
        }
        static revokeObjectURL(): void {}
      },
    );
    const file = new File(['text'], filename, { type: mimeType });
    const input = container.querySelector('input[type="file"]')!;
    expect(input.getAttribute('accept')?.split(',')).toContain(`.${filename.split('.').at(-1)}`);
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(container.querySelector('.staged-file-tag')?.textContent).toContain(filename);
    expect(fake.uploadAttachment).not.toHaveBeenCalled();
    await type(container.querySelector('textarea')!, 'Review the file');
    await click(container.querySelector('.ant-sender-actions-btn'));
    expect(fake.uploadAttachment).toHaveBeenCalledWith(
      'new-session',
      file,
      'text/plain',
      filename,
      expect.any(String),
      'file',
    );
    expect(fake.sendPrompt).toHaveBeenCalledWith('new-session', 'Review the file', [
      expect.objectContaining({ uri: 'blob://uploaded', mimeType: 'text/plain' }),
    ]);
    expect(container.querySelector('.staged-file-tag')).toBeNull();
  });

  it('keeps the text draft, focus and staged attachments separate from a phone prompt', async () => {
    await click(container.querySelector('.history-item'));
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep this draft');
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL(): string {
          return 'blob:staged';
        }
        static revokeObjectURL(): void {}
      },
    );
    const fileInput = container.querySelector('input[type="file"]')!;
    Object.defineProperty(fileInput, 'files', {
      value: [new File(['notes'], 'notes.pdf', { type: 'application/pdf' })],
      configurable: true,
    });
    await act(async () => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
    expect(container.querySelector('.staged-file-tag')?.textContent).toContain('notes.pdf');
    composer.focus();
    await act(async () => {
      await fake.voiceOptions!.onSubmit('解释一下这个问题', () => undefined, {
        mode: 'phone',
        depth: 'brief',
      });
    });
    expect(fake.sendPrompt).toHaveBeenCalledWith('s0', '解释一下这个问题', [], {
      mode: 'phone',
      depth: 'brief',
    });
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep this draft');
    expect(document.activeElement).toBe(composer);
    expect(container.querySelector('.staged-file-tag')?.textContent).toContain('notes.pdf');
  });

  it('retries a fatal response before any assistant text and keeps the composer draft', async () => {
    const promptId = '019a1e10-1234-7000-8000-000000000001';
    fake.getTimeline.mockResolvedValueOnce({
      events: [
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'user', id: promptId, content: 'Original request' },
        },
        { type: 'error', sessionId: 's0', message: 'Fatal provider failure' },
      ],
      lastSeq: 2,
      nextBefore: null,
    });
    await click(container.querySelector('.history-item'));
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep my follow-up draft');
    const retry = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Retry',
    );
    await click(retry ?? null);
    expect(fake.reviseMessage).toHaveBeenCalledWith(
      's0',
      { promptId, kind: 'retry', operationId: expect.any(String) },
      'Original request',
    );
    expect(fake.stopAndWait).not.toHaveBeenCalled();
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep my follow-up draft');
  });

  it('allows editing a processing last message and waits for Stop before submitting', async () => {
    const promptId = '019a1e10-1234-7000-8000-000000000001';
    fake.getTimeline.mockResolvedValueOnce({
      events: [
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'user', id: promptId, content: 'Original request' },
        },
        { type: 'session/turn_status', sessionId: 's0', status: 'running' },
      ],
      lastSeq: 2,
      nextBefore: null,
    });
    await click(container.querySelector('.history-item'));
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep this separate draft');
    await click(
      [...container.querySelectorAll('button')].find((button) => button.textContent === 'Edit') ??
        null,
    );
    await type(document.querySelector('[aria-label="Edit message text"]')!, 'Amended request');
    let stopped!: () => void;
    fake.stopAndWait.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          stopped = resolve;
        }),
    );
    await click(
      [...document.querySelectorAll('.ant-modal button')].find(
        (button) => button.textContent === 'Save and retry',
      ) ?? null,
    );
    expect(fake.stopAndWait).toHaveBeenCalledOnce();
    expect(fake.reviseMessage).not.toHaveBeenCalled();
    await act(async () => stopped());
    expect(fake.reviseMessage).toHaveBeenCalledWith(
      's0',
      { promptId, kind: 'amend', operationId: expect.any(String) },
      'Amended request',
    );
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep this separate draft');
  });

  it('deletes either message independently and hides Edit after a successful response', async () => {
    const promptId = '019a1e10-1234-7000-8000-000000000001';
    fake.getTimeline.mockResolvedValueOnce({
      events: [
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'user', id: promptId, content: 'Original request' },
        },
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'assistant', phase: 'final', content: 'Successful answer' },
        },
        { type: 'session/turn_status', sessionId: 's0', status: 'completed' },
      ],
      lastSeq: 3,
      nextBefore: null,
    });
    await click(container.querySelector('.history-item'));
    expect(
      [...container.querySelectorAll('button')].some((button) => button.textContent === 'Edit'),
    ).toBe(false);
    expect(container.querySelector('[aria-label="Delete response"]')).toBeNull();
    expect(container.querySelector('[aria-label="Delete message"]')).toBeNull();
    await click(container.querySelector('[aria-label="More response actions"]'));
    expect(fake.removeMessage).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull());
    await click(
      [...document.querySelectorAll('[role="menuitem"]')].find(
        (item) => item.textContent === 'Delete',
      ) ?? null,
    );
    expect(fake.removeMessage).toHaveBeenCalledWith('s0', promptId, 'assistant');
    expect(container.textContent).not.toContain('Successful answer');
    expect(container.textContent).toContain('Original request');
    await click(container.querySelector('[aria-label="More message actions"]'));
    await vi.waitFor(() =>
      expect(
        document.querySelector('.ant-dropdown:not(.ant-dropdown-hidden) [role="menuitem"]'),
      ).not.toBeNull(),
    );
    await click(
      [
        ...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) [role="menuitem"]'),
      ].find((item) => item.textContent === 'Delete') ?? null,
    );
    expect(fake.removeMessage).toHaveBeenCalledWith('s0', promptId, 'user');
    expect(container.textContent).not.toContain('Original request');
  });

  it('opens Browser / VM from the sidebar without replacing the conversation draft', async () => {
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep my unfinished conversation');
    await click(
      [...container.querySelectorAll('nav button')].find(
        (button) => button.textContent === 'Browser / VM',
      )!,
    );
    expect(document.body.textContent).toContain('Virtual machine');
    expect(fake.getEnvironment).toHaveBeenCalledOnce();
    expect(composer.isConnected).toBe(true);
    await click(container.querySelector('.new-chat-button'));
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep my unfinished conversation');
  });
  it('creates side Chat with workspace-write permissions', async () => {
    await type(container.querySelector('textarea')!, 'Save research notes');
    await click(container.querySelector('.ant-sender-actions-btn'));
    expect(fake.createSession).toHaveBeenCalledWith(
      expect.any(String),
      'workspace-write',
      undefined,
      expect.objectContaining({ kind: 'chat' }),
    );
  });

  it('applies new Chat model settings before sending the first prompt', async () => {
    const providerId = '00000000-0000-4000-8000-000000000001';
    fake.getLlmModels.mockResolvedValue({
      available: true,
      models: [
        {
          id: providerId,
          connectionId: providerId,
          providerName: 'Test provider',
          modelId: 'chosen-model',
          name: 'Chosen model',
          pricingKey: 'unpriced',
          enabled: true,
          contextTokens: 128000,
          outputTokens: 8192,
          adapter: 'openai',
          capabilities: { reasoning: true, tools: true, images: false, files: false },
          reasoningEfforts: ['high'],
          settings: {},
        },
      ],
      defaultModel: { providerId, modelId: 'chosen-model' },
      canTune: true,
    });
    await click(container.querySelector('.history-item'));
    await click(container.querySelector('.new-chat-button'));
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Use my chosen model');
    const trigger = container.querySelector('[aria-label="Model and reasoning settings"]')!;
    expect(trigger.closest('.composer-model-toolbar')).toBeTruthy();
    await click(trigger);
    await act(async () => {
      document
        .querySelector('[aria-label="AI model"]')!
        .closest('.ant-select')!
        .querySelector('.ant-select-selector')!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await click(
      document.querySelector('.ant-select-item-option[title="Test provider / chosen-model"]'),
    );
    await act(async () => {
      document
        .querySelector('[aria-label="Session reasoning effort"]')!
        .closest('.ant-select')!
        .querySelector('.ant-select-selector')!
        .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await click(document.querySelector('.ant-select-item-option[title="high"]'));
    await click(
      [...document.querySelectorAll('button')].find((button) => button.textContent === 'Apply')!,
    );
    expect(fake.createSession).not.toHaveBeenCalled();
    expect(composer.value).toBe('Use my chosen model');
    await click(container.querySelector('.ant-sender-actions-btn'));
    expect(fake.setLlmSessionSettings).toHaveBeenCalledWith('new-session', 0, {
      model: { providerId, modelId: 'chosen-model' },
      reasoningEffort: 'high',
    });
    expect(fake.setLlmSessionSettings.mock.invocationCallOrder[0]).toBeLessThan(
      fake.sendPrompt.mock.invocationCallOrder[0]!,
    );
  });

  it('retains workspace-write in the Chat recovery descriptor after a lost creation response', async () => {
    fake.createSession.mockRejectedValueOnce(new Error('connection lost'));
    await type(container.querySelector('textarea')!, 'Save research notes');
    await click(container.querySelector('.ant-sender-actions-btn'));
    expect(JSON.parse(sessionStorage.getItem('trinity.pendingCreation:user')!)).toMatchObject({
      profile: 'professional',
      policy: 'workspace-write',
    });
  });

  it('preserves the recorded policy when recovering an existing Chat creation operation', async () => {
    await act(async () => root.unmount());
    const operationId = '019a1e10-1234-7000-8000-000000000001';
    sessionStorage.setItem(
      'trinity.pendingCreation:user',
      JSON.stringify({ operationId, kind: 'chat', policy: 'read-only', title: 'Pending Chat' }),
    );
    fake.createSession.mockClear();
    root = createRoot(container);
    await act(async () => root.render(createElement(AntdApp, null, createElement(App))));
    expect(fake.createSession).toHaveBeenCalledWith('Pending Chat', 'read-only', undefined, {
      kind: 'chat',
      profile: 'professional',
      creationOperationId: operationId,
    });
    expect(sessionStorage.getItem('trinity.pendingCreation:user')).toBeNull();
  });

  it('shows DeepSeek progress and updates the history title if the call falls back to Browser', async () => {
    await click(container.querySelector('.history-item'));
    const update = { kind: 'tool_call', toolCallId: 'search-1' } as const;
    await emit({
      type: 'session/update',
      sessionId: 's0',
      update: { ...update, title: 'DeepSeek Search API', status: 'in_progress' },
    });
    expect(container.querySelector('[aria-label="Current tool activity"]')?.textContent).toContain(
      'DeepSeek Search API',
    );
    expect(container.querySelector('[aria-label="Browser activity"]')).toBeNull();
    await emit({
      type: 'session/update',
      sessionId: 's0',
      update: { ...update, title: 'Browser · Google Search', status: 'completed' },
    });
    expect(container.querySelector('.turn-activity')?.textContent).toContain(
      'Browser · Google Search',
    );
    expect(container.querySelector('.turn-activity')?.textContent).not.toContain(
      'DeepSeek Search API',
    );
  });

  it('shows Browser activity and opens the viewer without replacing the composer or draft', async () => {
    await click(container.querySelector('.history-item'));
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'Keep this browser follow-up');
    await emit({
      type: 'session/update',
      sessionId: 's0',
      update: {
        kind: 'tool_call',
        toolCallId: 'browser-1',
        title: 'Browser · Open page',
        status: 'in_progress',
      },
    });
    expect(container.querySelector('[aria-label="Browser activity"]')?.textContent).toContain(
      'Agent is browsing',
    );
    await click(
      Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === 'Open browser',
      ) ?? null,
    );
    expect(document.body.textContent).toContain('No active browser available');
    expect(fake.getBrowserPreview).toHaveBeenCalledOnce();
    await click(document.querySelector('.ant-modal-close'));
    expect(container.querySelector('textarea')).toBe(textarea);
    expect(textarea.value).toBe('Keep this browser follow-up');
  });
  it('shows a saved turn failure inline without presenting it as a new loading error', async () => {
    fake.getTimeline.mockResolvedValueOnce({
      events: [
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'user', content: 'Saved question' },
        },
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'assistant', content: 'Checking sources', phase: 'progress' },
        },
        { type: 'error', sessionId: 's0', message: 'Invalid URL' },
      ],
      lastSeq: 237,
      nextBefore: null,
    });
    await click(container.querySelector('.history-title'));
    expect(container.querySelector('.task-progress')?.textContent).toContain('Invalid URL');
    expect(container.querySelector('.user-message-heading')?.parentElement?.textContent).toContain(
      'Saved question',
    );
    expect(document.body.querySelector('.ant-message-notice')).toBeNull();
    expect(container.querySelector('.response-streaming')).toBeNull();
  });
  it('switches account profiles from Main and New while preserving the composer and draft', async () => {
    await click(
      Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
        (button) => button.textContent === 'Main chat',
      ) ?? null,
    );
    expect(container.querySelector('.mode-tabs')).not.toBeNull();
    await click(container.querySelector('.new-chat-button'));
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'A question to keep');
    expect(textarea.placeholder).toBe('Ask anything or describe a task…');
    await click(container.querySelector('.mode-tabs button:nth-child(2)'));
    expect(
      container.querySelector('.mode-tabs button:nth-child(2)')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(container.textContent).toContain('What’s on your mind?');
    expect(container.querySelector('textarea')).toBe(textarea);
    expect(textarea.value).toBe('A question to keep');
    expect(textarea.placeholder).toBe('Let’s talk…');
    expect(container.querySelector('.new-chat-button')?.textContent?.trim()).toBe('New');
    await click(container.querySelector('.mode-tabs button:first-child'));
    expect(textarea.value).toBe('A question to keep');
    expect(container.textContent).toContain('What would you like to work on?');
  });

  it('creates a companion conversation with no workspace and preserves the chosen profile', async () => {
    await click(container.querySelector('.new-chat-button'));
    await click(container.querySelector('.mode-tabs button:nth-child(2)'));
    expect(container.querySelector('.work-setup')).toBeNull();
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'Tell me a story');
    await act(async () =>
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }),
      ),
    );
    expect(fake.createSession).toHaveBeenCalledWith(
      expect.anything(),
      'workspace-write',
      undefined,
      expect.objectContaining({ kind: 'chat', profile: 'companion' }),
    );
  });

  it('returns from Scheduled to the live conversation with its draft intact', async () => {
    await click(container.querySelector('.history-item'));
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'Keep the next question');
    await click(
      Array.from(container.querySelectorAll('.sidebar-navigation button')).find((button) =>
        button.textContent?.includes('Scheduled'),
      ) ?? null,
    );
    expect(container.textContent).toContain('Scheduling isn’t available yet');
    expect(container.querySelector('.chat-panel')?.hasAttribute('hidden')).toBe(true);
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'Still running' },
    });
    await click(container.querySelector('.history-item'));
    expect(container.querySelector('.chat-panel')?.hasAttribute('hidden')).toBe(false);
    expect(container.textContent).toContain('Still running');
    expect(container.querySelector('textarea')).toBe(textarea);
    expect(textarea.value).toBe('Keep the next question');
  });

  it('returns from Calendar with the same draft, history nodes and live response', async () => {
    await click(container.querySelector('.history-item'));
    const textarea = container.querySelector('textarea')!;
    const history = container.querySelector('.history-item');
    await type(textarea, 'Keep my calendar question');
    await click(
      Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
        (b) => b.textContent?.trim() === 'Calendar',
      ) ?? null,
    );
    expect(container.textContent).toContain('Calendar is unavailable');
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'Calendar background response' },
    });
    await click(container.querySelector('.history-item'));
    expect(container.querySelector('textarea')).toBe(textarea);
    expect(container.querySelector('.history-item')).toBe(history);
    expect(textarea.value).toBe('Keep my calendar question');
    expect(container.textContent).toContain('Calendar background response');
  });

  it('puts professional workspace setup in New and audit in the account menu', async () => {
    expect(container.querySelector('[aria-label="Workspace for the next session"]')).toBeNull();
    expect(container.querySelector('.workspace-controls .account-menu-trigger')).toBeNull();
    expect(container.querySelector('.sidebar-account .account-menu-trigger')).not.toBeNull();
    await click(container.querySelector('.new-chat-button'));
    expect(container.querySelector('[aria-label="Conversation workspace"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Conversation permissions"]')).not.toBeNull();
  });

  it('creates a professional conversation without a folder choice using an automatic session workspace', async () => {
    await click(container.querySelector('.new-chat-button'));
    expect(container.textContent).toContain('Session workspace (automatic)');
    const textarea = container.querySelector('textarea')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      set.call(textarea, 'Start automatic Work');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () =>
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }),
      ),
    );
    expect(fake.createSession).toHaveBeenCalledWith(
      expect.anything(),
      'workspace-write',
      undefined,
      expect.objectContaining({ kind: 'chat', profile: 'professional' }),
    );
  });

  it('keeps the latest update visible through tool execution without disturbing the draft', async () => {
    await click(container.querySelector('.history-item'));
    await emit({ type: 'message/committed', message: { role: 'user', content: 'Fix sign-in' } });
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'Inspecting session handling' },
    });
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Inspecting session handling', phase: 'progress' },
    });
    const textarea = container.querySelector('textarea')!;
    await act(async () => textarea.focus());
    await type(textarea, 'Keep this draft');
    textarea.setSelectionRange(4, 4);
    fake.markdown.mockClear();
    dateRender.mockClear();
    await emit({
      type: 'session/update',
      update: {
        kind: 'tool_call',
        toolCallId: 'inspect',
        title: 'Read auth.ts',
        status: 'in_progress',
      },
    });
    const card = container.querySelector('[aria-label="Task progress"]')!;
    expect(card.closest('details')).toBeNull();
    expect(card.textContent).toContain('Inspecting session handling');
    expect(card.textContent).toContain('RunningRead auth.ts');
    expect(container.querySelector('.turn-activity')?.hasAttribute('open')).toBe(false);
    await emit({
      type: 'session/update',
      update: {
        kind: 'tool_call',
        toolCallId: 'inspect',
        title: 'Read auth.ts',
        status: 'completed',
        content: 'Detailed output',
      },
    });
    expect(card.textContent).toContain('CompletedRead auth.ts');
    expect(card.textContent).not.toContain('Detailed output');
    expect(container.querySelector('textarea')).toBe(textarea);
    expect(document.activeElement).toBe(textarea);
    expect(textarea.value).toBe('Keep this draft');
    expect(textarea.selectionStart).toBe(4);
    expect(fake.markdown).not.toHaveBeenCalled();
    expect(dateRender).not.toHaveBeenCalled();
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Sign-in fixed', phase: 'final' },
    });
    await emit({ type: 'session/turn_status', status: 'completed' });
    expect(card.textContent).toBe('Completed1 tool call');
    expect(container.querySelector('.md')?.textContent).toBe('Sign-in fixed');
    expect(container.querySelector('.turn-progress')?.textContent).toContain(
      'Inspecting session handling',
    );
  });

  it('bounds parallel tool activity and keeps failures visible while work continues', async () => {
    await click(container.querySelector('.history-item'));
    for (let index = 0; index < 6; index++) {
      await emit({
        type: 'session/update',
        update: {
          kind: 'tool_call',
          toolCallId: `tool-${index}`,
          title: `Explore module ${index}`,
          status: index === 0 ? 'pending' : 'in_progress',
        },
      });
    }
    const card = container.querySelector('[aria-label="Task progress"]')!;
    expect(card.querySelectorAll(':scope > .task-progress-tools > li')).toHaveLength(4);
    expect(card.textContent).toContain('QueuedExplore module 0');
    const more = card.querySelector('details')!;
    expect(more.hasAttribute('open')).toBe(false);
    expect(more.querySelector('summary')?.textContent).toBe('Show 2 more active tool calls');
    expect(more.querySelectorAll('li')).toHaveLength(2);
    await click(more.querySelector('summary'));
    expect(more.hasAttribute('open')).toBe(true);
    await emit({
      type: 'session/update',
      update: {
        kind: 'tool_call',
        toolCallId: 'tool-0',
        title: 'Explore module 0',
        status: 'failed',
      },
    });
    expect(card.textContent).toContain(
      '0 of 6 tool calls succeeded · 1 failed — Agent is continuing',
    );
    expect(card.querySelector('details')).toBe(more);
    expect(more.hasAttribute('open')).toBe(true);
    await emit({ type: 'session/turn_status', status: 'aborted' });
    expect(card.textContent).toBe('Task stopped6 tool calls');
    expect(card.querySelector('.task-progress-tools')).toBeNull();
  });

  it('replays a single response with collapsed activity and Trinity-style source evidence', async () => {
    await click(container.querySelector('.history-item'));
    await emit({ type: 'message/committed', message: { role: 'user', content: 'Research' } });
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Reading primary sources', phase: 'progress' },
    });
    await emit({
      type: 'session/update',
      update: { kind: 'tool_call', toolCallId: 'read', title: 'browser', status: 'completed' },
    });
    const citations = [
      {
        kind: 'web_source' as const,
        label: 'Primary announcement',
        url: 'https://example.com/announcement',
        detail: 'Observed public passage.',
        callId: 'read',
        evidenceSeq: 5,
      },
    ];
    await emit({
      type: 'message/committed',
      message: {
        role: 'assistant',
        content: 'A supported answer',
        phase: 'final',
        citationList: citations,
      },
    });
    await emit({ type: 'session/turn_status', status: 'completed' });
    expect(container.querySelectorAll('.assistant-response')).toHaveLength(1);
    expect(container.querySelector('.md')?.textContent).toBe('A supported answer');
    expect(container.querySelector('.turn-activity')?.hasAttribute('open')).toBe(false);
    expect(container.querySelector('.answer-sources')?.textContent).toContain(
      'Sources · 1 citation · 1 source',
    );
    const textarea = container.querySelector('textarea')!;
    await act(async () => textarea.focus());
    await type(textarea, 'Next draft');
    fake.markdown.mockClear();
    await click(
      [...container.querySelectorAll('button')].find(
        (button) => button.textContent === 'View evidence',
      ) ?? null,
    );
    const link = document.body.querySelector<HTMLAnchorElement>('.answer-evidence a');
    expect(link?.href).toBe('https://example.com/announcement');
    expect(document.body.querySelector('.answer-evidence')?.textContent).toContain(
      'Observed public passage.',
    );
    expect(fake.markdown).not.toHaveBeenCalled();
    expect(textarea.value).toBe('Next draft');
  });
  it('clears stale approval and streaming state when an errored turn ends', async () => {
    await click(container.querySelector('.history-item'));
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'working' },
    });
    await emit({
      type: 'session/update',
      update: {
        kind: 'permission_request',
        approvalId: 'approval',
        toolName: 'bash',
        title: 'browser',
        argsPreview: 'browser',
        status: 'pending',
      },
    });
    expect(document.body.querySelector('.ant-modal')).not.toBeNull();
    expect(container.querySelector('.task-progress [role="status"]')?.textContent).toBe(
      'Waiting for your approval',
    );
    await emit({ type: 'error', message: 'turn failed' });
    const modal = document.body.querySelector<HTMLElement>('.ant-modal');
    expect(
      modal === null ||
        modal.classList.contains('ant-zoom-leave') ||
        modal.closest<HTMLElement>('.ant-modal-wrap')?.style.display === 'none',
    ).toBe(true);
    expect(container.querySelector('.response-streaming')).toBeNull();
    expect(container.querySelector('.task-progress')?.textContent).toContain(
      'The task could not finish',
    );
    expect(container.querySelector('.task-progress')?.textContent).not.toContain('Waiting');
  });

  it('offers Stop during approval and waits for the active worker terminal event', async () => {
    await click(container.querySelector('.history-item'));
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'working' },
    });
    await emit({
      type: 'session/update',
      update: {
        kind: 'permission_request',
        approvalId: 'approval',
        toolName: 'bash',
        title: 'browser',
        argsPreview: 'browser',
        status: 'pending',
      },
    });
    await click(
      [...document.body.querySelectorAll('button')].find(
        (button) => button.textContent === 'Stop task',
      ) ?? null,
    );
    expect(fake.cancelTurn).toHaveBeenCalledWith('s0');
    expect(container.querySelector('.response-streaming')).not.toBeNull();
    await emit({ type: 'session/turn_status', status: 'aborted' });
    expect(container.querySelector('.response-streaming')).toBeNull();
  });

  it('clears an already-stopped turn when clicking the composer Stop button', async () => {
    await click(container.querySelector('.history-item'));
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'stale working' },
    });
    fake.cancelTurn.mockResolvedValueOnce({ ok: true, alreadyStopped: true });
    await click(container.querySelector('[aria-label="Stop active task"]'));
    expect(fake.cancelTurn).toHaveBeenCalledWith('s0');
    expect(container.querySelector('.response-streaming')).toBeNull();
    expect(container.querySelector('.md')).toBeNull();
    expect(container.querySelector('.turn-progress')?.textContent).toContain('stale working');
  });

  it('displays chunks before commit after replay and between assistant steps', async () => {
    await click(container.querySelector('.history-item'));
    await emit({ type: 'message/committed', message: { role: 'user', content: 'Question' } });
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'First step' },
    });
    expect(container.querySelector('.md')?.textContent).toContain('First step');
    expect(container.querySelector('.response-streaming')).not.toBeNull();
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'First step' },
    });
    fake.markdown.mockClear();
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'Next step' },
    });
    expect(Array.from(container.querySelectorAll('.md'), (node) => node.textContent)).toEqual([
      'Next step▋',
    ]);
    expect(fake.markdown.mock.calls.map(([content]) => content)).toEqual(['Next step']);
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Next step done' },
    });
    await emit({ type: 'session/turn_status', status: 'completed' });
    expect(container.querySelectorAll('.assistant-response')).toHaveLength(1);
    expect(container.querySelector('.turn-progress')?.textContent).toContain('First step');
    expect(container.querySelector('.turn-activity')?.hasAttribute('open')).toBe(false);
    expect(container.querySelector('.response-streaming')).toBeNull();
  });
  it('expands conversation actions without replacing the composer or its draft', async () => {
    await click(container.querySelector('.history-title'));
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep this draft while opening actions');
    const toggle = container.querySelector('[aria-label="Conversation actions"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(
      container
        .querySelector('#conversation-actions')
        ?.classList.contains('workspace-controls-open'),
    ).toBe(true);
    expect(container.querySelector('[aria-label="Session settings"]')).not.toBeNull();
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep this draft while opening actions');
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await click(toggle);
    await click(container.querySelectorAll('.history-title')[1]!);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('exposes session settings and keyboard accessible history actions', async () => {
    const title = container.querySelector<HTMLButtonElement>('.history-title')!;
    expect(title.tagName).toBe('BUTTON');
    expect(title.textContent).toBe('Conversation 0');
    expect(container.querySelector('[aria-label="Actions for Conversation 0"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Session settings"]')).toBeNull();
    expect(
      container.querySelector('[aria-label="Account menu for user@example.com"]'),
    ).not.toBeNull();
    await act(async () => title.focus());
    expect(document.activeElement).toBe(title);
    await click(title);
    expect(title.getAttribute('aria-current')).toBe('true');
    expect(container.querySelectorAll('.history-title[aria-current="true"]')).toHaveLength(1);
    expect(fake.onEvent).toBeTypeOf('function');
    const composer = container.querySelector('textarea')!;
    await type(composer, 'Keep my unfinished settings follow-up');
    await click(container.querySelector('[aria-label="Session settings"]'));
    expect(fake.getSessionSettings).toHaveBeenCalledWith('s0', expect.any(AbortSignal));
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      '/workspace/user',
    );
    expect(document.body.querySelector('[aria-label="Tool permissions"]')).not.toBeNull();
    expect(
      document.body.querySelector('[aria-label="Tool permissions for the next session"]'),
    ).toBeNull();
    await click(document.querySelector('.ant-modal-close'));
    expect(container.querySelector('textarea')).toBe(composer);
    expect(composer.value).toBe('Keep my unfinished settings follow-up');
    await click(container.querySelector('[aria-label="Session settings"]'));
    await click(container.querySelectorAll('.history-title')[1]!);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it('creates a related conversation from a history item without opening it first', async () => {
    await click(container.querySelector('.history-title'));
    expect(container.querySelector('#conversation-actions')?.textContent).not.toContain(
      'Create related conversation',
    );
    fake.getTimeline.mockReset().mockResolvedValue({
      events: [
        {
          type: 'message/committed',
          sessionId: 's1',
          message: {
            id: '00000000-0000-4000-8000-000000000011',
            role: 'user',
            content: 'Use this as the related brief',
          },
        },
      ],
      lastSeq: 1,
      nextBefore: null,
    });
    await click(container.querySelector('[aria-label="Actions for Conversation 1"]'));
    const create = [
      ...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) [role="menuitem"]'),
    ].find((item) => item.textContent === 'Create related conversation');
    await click(create ?? null);
    expect(fake.getTimeline).toHaveBeenCalledWith('s1', undefined);
    expect(container.querySelector('textarea')?.value).toBe('Use this as the related brief');
    await click(container.querySelector('.ant-sender-actions-btn'));
    expect(fake.createSession).toHaveBeenCalledWith(
      'Use this as the related brief',
      'workspace-write',
      undefined,
      expect.objectContaining({ originSessionId: 's1' }),
    );
  });

  it('shares the latest completed answer from a history item without switching conversations', async () => {
    await click(container.querySelector('.history-title'));
    await emit({
      type: 'message/committed',
      sessionId: 's0',
      message: {
        id: '00000000-0000-4000-8000-000000000012',
        role: 'assistant',
        phase: 'final',
        content: 'Active answer',
      },
    });
    expect(container.querySelector('#conversation-actions')?.textContent).not.toContain(
      'Share answer link',
    );
    fake.getTimeline.mockReset().mockResolvedValue({
      events: [
        {
          type: 'message/committed',
          sessionId: 's1',
          message: {
            id: '00000000-0000-4000-8000-000000000013',
            role: 'assistant',
            phase: 'final',
            content: 'Answer from history',
          },
        },
      ],
      lastSeq: 1,
      nextBefore: null,
    });
    await click(container.querySelector('[aria-label="Actions for Conversation 1"]'));
    const share = [
      ...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) [role="menuitem"]'),
    ].find((item) => item.textContent === 'Share answer link');
    await click(share ?? null);
    expect(fake.getTimeline).toHaveBeenCalledWith('s1', undefined);
    expect(fake.shareBack).toHaveBeenCalledWith('s1', '00000000-0000-4000-8000-000000000013');
    expect(container.querySelector('.history-title[aria-current="true"]')?.textContent).toBe(
      'Conversation 0',
    );
  });

  it('starts with history collapsed on phones and lets the user restore it', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addListener: () => undefined,
      removeListener: () => undefined,
    }));
    await act(async () =>
      root.render(createElement(AntdApp, null, createElement(App, { key: 'phone' }))),
    );
    expect(container.querySelector('#conversation-history')?.hasAttribute('hidden')).toBe(true);
    expect(container.querySelector('textarea')).not.toBeNull();
    await click(container.querySelector('.history-toggle'));
    expect(container.querySelector('#conversation-history')?.hasAttribute('hidden')).toBe(false);
    expect(container.querySelectorAll('.history-title')).toHaveLength(12);
  });

  it('shows task guidance and composing shortcuts without submitting a prompt', () => {
    expect(container.querySelector('.empty-chat-description')?.textContent).toContain(
      'Research a topic',
    );
    expect(container.querySelector('.composer-hint')?.textContent).toContain('Shift + Enter');
    expect(fake.sendPrompt).not.toHaveBeenCalled();
  });

  it('keeps draft updates local without rerendering history or completed messages', async () => {
    await click(container.querySelector('.history-item'));
    await emit({ type: 'message/committed', message: { role: 'user', content: 'Question' } });
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Completed answer' },
    });
    const textarea = container.querySelector('textarea')!;
    await act(async () => textarea.focus());
    dateRender.mockClear();
    fake.markdown.mockClear();

    for (const value of ['n', 'ne', 'next question']) await type(textarea, value);

    expect(dateRender).not.toHaveBeenCalled();
    expect(fake.markdown).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(textarea);
    expect(container.querySelector('textarea')).toBe(textarea);
    expect(textarea.value).toBe('next question');
  });

  it('preserves focus and a new draft during streaming, session creation and layout updates', async () => {
    const textarea = container.querySelector('textarea')!;
    await act(async () => textarea.focus());
    await type(textarea, 'First prompt');
    await click(container.querySelector('.ant-sender-actions-btn'));
    expect(fake.sendPrompt).toHaveBeenCalledWith('new-session', 'First prompt', []);
    expect(container.querySelector('textarea')).toBe(textarea);
    await type(textarea, 'Draft for next turn');
    textarea.setSelectionRange(5, 5);
    fake.markdown.mockClear();
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'Streaming answer' },
    });
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: ' continues' },
    });
    await emit({ type: 'session/turn_status', status: 'completed' });
    await click(container.querySelector('.history-toggle'));

    expect(container.querySelector('textarea')).toBe(textarea);
    expect(document.activeElement).toBe(textarea);
    expect(textarea.value).toBe('Draft for next turn');
    expect(textarea.selectionStart).toBe(5);
    expect(textarea.selectionEnd).toBe(5);
    expect(fake.markdown.mock.calls.map(([content]) => content)).toEqual([
      'Streaming answer',
      'Streaming answer continues',
      'Streaming answer continues',
    ]);
  });

  it('only rerenders the active message when a new stream chunk arrives', async () => {
    await click(container.querySelector('.history-item'));
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Earlier answer' },
    });
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'Next prompt');
    await click(container.querySelector('.ant-sender-actions-btn'));
    fake.markdown.mockClear();
    dateRender.mockClear();

    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'New answer' },
    });

    expect(fake.markdown.mock.calls.map(([content]) => content)).toEqual(['New answer']);
    expect(dateRender).not.toHaveBeenCalled();
  });

  it('copies a response and toggles feedback without rerendering its Markdown', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await click(container.querySelector('.history-item'));
    const content = '## Summary\n\n```ts\nconst value = 42;\n```';
    await emit({ type: 'message/committed', message: { role: 'assistant', content } });
    expect(container.querySelector('article[aria-label="Trinity response"]')).not.toBeNull();
    fake.markdown.mockClear();

    await click(container.querySelector('[aria-label="Copy response"]'));
    expect(writeText).toHaveBeenCalledWith(content);
    expect(container.querySelector('.response-action-status')?.textContent).toBe('Copied');

    const like = container.querySelector('[aria-label="Like response"]');
    const dislike = container.querySelector('[aria-label="Dislike response"]');
    await click(like);
    expect(like?.getAttribute('aria-pressed')).toBe('true');
    expect(dislike?.getAttribute('aria-pressed')).toBe('false');
    await click(dislike);
    expect(like?.getAttribute('aria-pressed')).toBe('false');
    expect(dislike?.getAttribute('aria-pressed')).toBe('true');
    await click(dislike);
    expect(dislike?.getAttribute('aria-pressed')).toBe('false');
    expect(fake.markdown).not.toHaveBeenCalled();

    await click(like);
    await emit({
      type: 'message/committed',
      message: { role: 'user', content: 'Another question' },
    });
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Another response' },
    });
    const likes = container.querySelectorAll('[aria-label="Like response"]');
    expect(likes[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(likes[1]?.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows clipboard failures and allows a successful retry', async () => {
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('Clipboard permission denied'))
      .mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await click(container.querySelector('.history-item'));
    await emit({ type: 'message/committed', message: { role: 'assistant', content: 'An answer' } });
    await click(container.querySelector('[aria-label="Copy response"]'));
    expect(container.querySelector('.response-action-status')?.textContent).toContain(
      'Could not copy',
    );
    await click(container.querySelector('[aria-label="Copy response"]'));
    expect(container.querySelector('.response-action-status')?.textContent).toBe('Copied');
  });

  it('offers manual copying when the clipboard API is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    await click(container.querySelector('.history-item'));
    await emit({ type: 'message/committed', message: { role: 'assistant', content: 'An answer' } });
    await click(container.querySelector('[aria-label="Copy response"]'));
    expect(container.querySelector('.response-action-status')?.textContent).toContain(
      'copy manually',
    );
  });

  it('uses the same action row for both roles while streaming and after completion', async () => {
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'First prompt');
    await click(container.querySelector('.ant-sender-actions-btn'));
    await emit({
      type: 'session/update',
      update: { kind: 'agent_message_chunk', text: 'In progress' },
    });
    expect(container.querySelector('.response-streaming')?.textContent).toBe('Working');
    expect(container.querySelectorAll('.response-actions')).toHaveLength(2);
    expect(container.querySelector('.ant-typography-copy')).toBeNull();
    await emit({ type: 'session/turn_status', status: 'completed' });
    expect(container.querySelector('.response-streaming')).toBeNull();
    expect(container.querySelectorAll('.response-actions')).toHaveLength(2);
    await click(container.querySelector('.new-chat-button'));
    expect(container.querySelector('.response-actions')).toBeNull();
  });

  it('renders saved timestamps on both user and assistant messages during replay', async () => {
    await click(container.querySelector('.history-item'));
    const userAt = '2026-10-07T06:00:00.000Z';
    const assistantAt = '2026-10-07T06:01:00.000Z';
    await emit({
      type: 'message/committed',
      message: { role: 'user', content: 'Yesterday', at: userAt },
    });
    await emit({
      type: 'message/committed',
      message: { role: 'assistant', content: 'Saved reply', at: assistantAt },
    });
    expect(container.querySelector('.user-message-heading time')?.getAttribute('datetime')).toBe(
      userAt,
    );
    expect(container.querySelector('.response-heading time')?.getAttribute('datetime')).toBe(
      assistantAt,
    );
    expect(container.querySelector('.response-heading time')?.getAttribute('title')).toBe(
      `Oct 8 (${Intl.DateTimeFormat().resolvedOptions().timeZone})`,
    );
  });

  it('reconciles optimistic timestamps without clearing a draft or duplicating messages', async () => {
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'First prompt');
    await click(container.querySelector('.ant-sender-actions-btn'));
    expect(container.querySelectorAll('time.message-timestamp')).toHaveLength(2);
    await type(textarea, 'Next draft');
    const at = '2026-10-08T06:00:02.000Z';
    await emit({
      type: 'message/committed',
      message: { role: 'user', content: 'First prompt', at },
    });
    await emit({ type: 'message/committed', message: { role: 'assistant', content: 'Reply', at } });
    expect(container.querySelectorAll('time.message-timestamp')).toHaveLength(2);
    expect(
      [...container.querySelectorAll('time.message-timestamp')].map((node) =>
        node.getAttribute('datetime'),
      ),
    ).toEqual([at, at]);
    expect(textarea.value).toBe('Next draft');
  });

  it('preserves separate drafts when starting and selecting conversations', async () => {
    await click(
      Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
        (button) => button.textContent === 'Main chat',
      ) ?? null,
    );
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'Draft');
    await click(container.querySelector('.new-chat-button'));
    expect(textarea.value).toBe('');
    await type(textarea, 'Another draft');
    await click(container.querySelector('.history-item'));
    expect(textarea.value).toBe('');
    await click(
      Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
        (button) => button.textContent === 'Main chat',
      ) ?? null,
    );
    expect(textarea.value).toBe('Draft');
    await click(container.querySelector('.new-chat-button'));
    expect(textarea.value).toBe('Another draft');
  });

  it('keeps Stop available beside steering input for the active turn', async () => {
    const textarea = container.querySelector('textarea')!;
    await type(textarea, 'Run a task');
    await click(container.querySelector('.ant-sender-actions-btn'));
    await click(container.querySelector('[aria-label="Stop active task"]'));
    expect(fake.cancelTurn).toHaveBeenCalledWith('new-session');
  });
});

it('offers a conversation command prefix and sends it with approval', async () => {
  await click(container.querySelector('.history-item'));
  await emit({
    type: 'session/update',
    update: {
      kind: 'permission_request',
      approvalId: 'a',
      toolName: 'bash',
      toolCallId: 'c',
      title: 'custom-cli inspect',
      argsPreview: JSON.stringify({ command: 'custom-cli inspect' }),
      status: 'pending',
    },
  });
  const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Command prefix"]');
  expect(input?.value).toBe('custom-cli');
  await click(
    [...document.body.querySelectorAll('button')].find(
      (node) => node.textContent === 'Allow pattern for conversation',
    ) ?? null,
  );
  expect(fake.respondApproval).toHaveBeenCalledWith('s0', 'a', 'allowed', ['custom-cli']);
});

it('shows turn and session costs during usage updates while preserving focus, draft and history', async () => {
  await click(container.querySelector('.history-item'));
  await emit({
    type: 'message/committed',
    sessionId: 's0',
    message: { id: '00000000-0000-4000-8000-000000000001', role: 'user', content: 'old' },
  });
  await emit({
    type: 'message/committed',
    sessionId: 's0',
    message: { role: 'assistant', phase: 'final', content: 'old answer' },
  });
  await emit({
    type: 'message/committed',
    sessionId: 's0',
    message: { id: '00000000-0000-4000-8000-000000000002', role: 'user', content: 'new' },
  });
  const textarea = container.querySelector('textarea')!;
  await act(async () => textarea.focus());
  await type(textarea, 'Keep draft');
  fake.markdown.mockClear();
  const usage = {
    requestId: '00000000-0000-4000-8000-000000000003',
    promptId: '00000000-0000-4000-8000-000000000002',
    model: 'fake/a',
    purpose: 'assistant' as const,
    tokens: {
      inputTokens: 100,
      uncachedInputTokens: 40,
      cacheReadTokens: 50,
      cacheWriteTokens: 10,
      outputTokens: 20,
      reasoningTokens: 5,
    },
    cost: { currency: 'USD', amount: '0.00031500000000' },
  };
  await emit({ type: 'model/usage', sessionId: 's0', usage });
  await emit({ type: 'model/usage', sessionId: 's0', usage });
  const retrievalBase = {
    attemptId: '00000000-0000-4000-8000-000000000004',
    promptId: '00000000-0000-4000-8000-000000000002',
    callId: 'research-call',
    attempt: 1,
    provider: 'deepseek-api' as const,
    operation: 'fetch' as const,
    providerConfigRevision: 'deepseek:1:1',
    reservedCost: { currency: 'CNY', amount: '0.00500000000000' },
    rate: { version: 'test-v1', currency: 'CNY', perSuccessfulRequest: '0.005' },
  };
  const retrieval = {
    ...retrievalBase,
    stage: 'settled' as const,
    outcome: 'billable' as const,
    cost: retrievalBase.reservedCost,
    reason: 'provider-markdown',
  };
  await emit({ type: 'web/usage', sessionId: 's0', usage: retrieval });
  await emit({ type: 'web/usage', sessionId: 's0', usage: retrieval });
  const uncertainRetrieval = {
    ...retrievalBase,
    attemptId: '00000000-0000-4000-8000-000000000005',
    operation: 'search' as const,
    stage: 'unknown' as const,
    outcome: 'unknown' as const,
    reason: 'uncertain-execution',
  };
  await emit({ type: 'web/usage', sessionId: 's0', usage: uncertainRetrieval });
  expect(container.querySelector('[aria-label="Session usage"]')?.textContent).toContain(
    '120 tokens',
  );
  expect(container.querySelector('[aria-label="Session usage"]')?.textContent).toContain(
    'USD 0.000315 + CNY 0.01',
  );
  expect(container.querySelectorAll('[aria-label="Turn usage"]')[1]?.textContent).toContain(
    '120 tokens',
  );
  expect(container.querySelectorAll('[aria-label="Turn usage"]')[1]?.textContent).toContain(
    'USD 0.000315 + CNY 0.01',
  );
  expect(container.querySelector('textarea')).toBe(textarea);
  expect(document.activeElement).toBe(textarea);
  expect(textarea.value).toBe('Keep draft');
  expect(fake.markdown).not.toHaveBeenCalledWith('old answer');
  await click(container.querySelectorAll('[aria-label="Turn usage"]')[1]!);
  expect(document.body.textContent).toContain('Uncached input');
  expect(document.body.textContent).toContain('Cache write');
  expect(document.body.textContent).toContain('Of which reasoning');
  expect(document.body.textContent).toContain('2 retrieval attempts');
  expect(document.body.textContent).toContain('Web retrieval · CNY 0.01');
  expect(document.body.textContent).toContain('Unknown; reservation retained');
  expect(document.body.textContent).toContain(
    'The displayed total includes its reserved estimate.',
  );
  await click(container.querySelector('[aria-label="Session usage"]'));
  expect(document.body.textContent).toContain('Estimated total cost: USD 0.000315 + CNY 0.01');
});

it('opens history in the main view with the original prompt and independent drafts', async () => {
  const mainButton =
    Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
      (button) => button.textContent === 'Main chat',
    ) ?? null;
  await click(mainButton);
  const input = container.querySelector('textarea')!;
  await type(input, 'Main draft');
  fake.getTimeline
    .mockResolvedValueOnce({
      events: [
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'assistant', phase: 'final', content: 'Saved answer' },
        },
      ],
      lastSeq: 500,
      nextBefore: 301,
    })
    .mockResolvedValueOnce({
      events: [
        {
          type: 'message/committed',
          sessionId: 's0',
          message: { role: 'user', content: 'Original input\nwith another line' },
        },
      ],
      lastSeq: 500,
      nextBefore: 101,
    });
  await click(container.querySelector('.history-title'));
  expect(container.querySelector('.side-conversation')).toBeNull();
  expect(container.querySelector('.workspace-heading')?.textContent).toContain('Conversation 0');
  expect(container.querySelector('.user-message-heading')?.parentElement?.textContent).toContain(
    'Original input\nwith another line',
  );
  expect(container.querySelector('[aria-label="Copy message"]')).not.toBeNull();
  expect(container.querySelector('.md')?.textContent).toBe('Saved answer');
  expect(fake.getTimeline).toHaveBeenCalledWith('s0', 301);
  expect(container.querySelector('textarea')).toBe(input);
  expect(input.value).toBe('');
  await type(input, 'History draft');
  await click(mainButton);
  expect(input.value).toBe('Main draft');
  await click(container.querySelector('.history-title'));
  expect(input.value).toBe('History draft');
  const olderButton =
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Load older messages',
    ) ?? null;
  fake.getTimeline.mockResolvedValueOnce({
    events: [
      {
        type: 'message/committed',
        sessionId: 's0',
        message: { role: 'user', content: 'Earlier input' },
      },
      {
        type: 'message/committed',
        sessionId: 's0',
        message: { role: 'assistant', phase: 'final', content: 'Earlier answer' },
      },
    ],
    lastSeq: 500,
    nextBefore: null,
  });
  await click(olderButton);
  expect(fake.getTimeline).toHaveBeenCalledWith('s0', 101);
  expect(
    Array.from(
      container.querySelectorAll('.user-message-heading'),
      (node) => node.parentElement?.textContent,
    ),
  ).toEqual([expect.stringContaining('Earlier input'), expect.stringContaining('Original input')]);
  expect(input.value).toBe('History draft');
  expect(container.querySelector('textarea')).toBe(input);
});

it('groups Main exchanges by prompt date while retaining streaming nodes, focus and drafts across timezone changes', async () => {
  localStorage.setItem('trinity.history.timezone', 'UTC');
  const events: ServerEvent[] = [
    {
      type: 'message/committed',
      sessionId: 'main-session',
      message: { id: 'p1', role: 'user', content: 'Before midnight', at: '2026-11-02T23:59:00Z' },
    },
    {
      type: 'message/committed',
      sessionId: 'main-session',
      message: {
        role: 'assistant',
        phase: 'final',
        content: 'After midnight response',
        at: '2026-11-03T00:01:00Z',
      },
    },
    {
      type: 'message/committed',
      sessionId: 'main-session',
      message: { id: 'p2', role: 'user', content: 'Next request', at: '2026-11-03T00:02:00Z' },
    },
  ];
  await click(
    Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
      (button) => button.textContent === 'Main chat',
    ) ?? null,
  );
  for (const event of events) await emit(event);
  expect(
    [...container.querySelectorAll('.chat-date-separator')].map((node) => node.textContent),
  ).toEqual(['2026-11-02', '2026-11-03']);
  const composer = container.querySelector('textarea')!;
  await type(composer, 'Keep my draft');
  composer.focus();
  const answer = container.querySelector('.md');
  await emit({
    type: 'session/update',
    sessionId: 'main-session',
    update: { kind: 'agent_message_chunk', text: 'Streaming response' },
  });
  await act(async () => {
    localStorage.setItem('trinity.history.timezone', 'Asia/Hong_Kong');
    window.dispatchEvent(new Event('trinity-history-timezone'));
  });
  expect(
    [...container.querySelectorAll('.chat-date-separator')].map((node) => node.textContent),
  ).toEqual(['2026-11-03']);
  expect(container.querySelector('.md')).toBe(answer);
  expect(container.querySelector('textarea')).toBe(composer);
  expect(composer.value).toBe('Keep my draft');
  expect(document.activeElement).toBe(composer);
  localStorage.removeItem('trinity.history.timezone');
});

it('switches the account mode from Main, keeps separate Main drafts, and restores the preference on login', async () => {
  const mainButton = (): Element | null =>
    Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
      (button) => button.textContent === 'Main chat',
    ) ?? null;
  const modeButton = (profile: string): Element | null =>
    Array.from(container.querySelectorAll('.mode-tabs button')).find(
      (button) => button.textContent === profile,
    ) ?? null;
  await click(mainButton());
  const composer = container.querySelector('textarea')!;
  await type(composer, 'Professional draft');
  await click(modeButton('Companion'));
  expect(fake.setConversationPreferences).toHaveBeenCalledWith({ profile: 'companion' });
  expect(modeButton('Companion')?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('textarea')).toBe(composer);
  await type(composer, 'Companion draft');
  await click(modeButton('Professional'));
  expect(composer.value).toBe('Professional draft');
  await click(modeButton('Companion'));
  expect(composer.value).toBe('Companion draft');
  await click(container.querySelector('.new-chat-button'));
  expect(modeButton('Companion')?.getAttribute('aria-pressed')).toBe('true');
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(createElement(AntdApp, null, createElement(App))));
  expect(modeButton('Companion')?.getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('textarea')?.value).toBe('Companion draft');
});

it('keeps the current account mode and draft when saving the new mode fails', async () => {
  const input = container.querySelector('textarea')!;
  await type(input, 'Keep this draft');
  fake.setConversationPreferences.mockRejectedValueOnce(new Error('Save unavailable'));
  await click(
    Array.from(container.querySelectorAll('.mode-tabs button')).find(
      (button) => button.textContent === 'Companion',
    ) ?? null,
  );
  expect(container.querySelector('.mode-tabs [aria-pressed="true"]')?.textContent).toBe(
    'Professional',
  );
  expect(input.value).toBe('Keep this draft');
  expect(document.body.textContent).toContain('Save unavailable');
});

it('updates the Main heading to the date at the top of the scroller without changing focus or the draft', async () => {
  localStorage.setItem('trinity.history.timezone', 'UTC');
  await click(
    Array.from(container.querySelectorAll('.sidebar-navigation button')).find(
      (button) => button.textContent === 'Main chat',
    ) ?? null,
  );
  for (const [id, at] of [
    ['p1', '2026-11-02T10:00:00Z'],
    ['p2', '2026-11-03T10:00:00Z'],
  ] as const) {
    await emit({
      type: 'message/committed',
      sessionId: 'main-session',
      message: { id, role: 'user', content: id, at },
    });
  }
  const input = container.querySelector('textarea')!;
  await type(input, 'Keep my scroll draft');
  input.focus();
  const markers = [...container.querySelectorAll('.chat-date-separator time')];
  const bounds = (top: number): DOMRect => ({
    top,
    bottom: top + 20,
    left: 0,
    right: 100,
    width: 100,
    height: 20,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
  vi.spyOn(markers[0]!, 'getBoundingClientRect').mockReturnValue(bounds(-20));
  const second = vi.spyOn(markers[1]!, 'getBoundingClientRect').mockReturnValue(bounds(200));
  const scroll = async (): Promise<void> => {
    await act(async () => {
      container.querySelector('.chat-messages')!.dispatchEvent(new Event('scroll'));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
  };
  await scroll();
  expect(container.querySelector('.workspace-heading time')?.textContent).toBe('2026-11-02');
  second.mockReturnValue(bounds(-1));
  await scroll();
  expect(container.querySelector('.workspace-heading time')?.textContent).toBe('2026-11-03');
  expect(container.querySelector('.workspace-heading')?.textContent).not.toContain('Main chat');
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('Keep my scroll draft');
  localStorage.removeItem('trinity.history.timezone');
});
