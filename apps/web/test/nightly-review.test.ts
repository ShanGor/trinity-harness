// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AcpClient } from '@trinity-harness/client-acp';
import { ScheduledTasks } from '../src/scheduled-tasks';

let root: Root;
let container: HTMLDivElement;
let client: AcpClient;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const computedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => computedStyle(element));
  client = new AcpClient();
  vi.spyOn(client, 'getSchedules').mockResolvedValue({ available: true, schedules: [] });
  vi.spyOn(client, 'getInbox').mockResolvedValue({ available: true, items: [] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('prepares a reviewable nightly schedule without enabling it on preset selection', async () => {
  const create = vi.spyOn(client, 'createSchedule');
  await act(async () =>
    root.render(createElement(ScheduledTasks, { client, sessions: [], onOpen: vi.fn() })),
  );
  const preset = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Nightly memory review',
  )!;
  await act(async () => preset.click());
  expect(document.body.textContent).toContain('Enable nightly memory review');
  expect(document.body.textContent).toContain('No automatic Persona changes');
  expect((document.querySelector('input[id="title"]') as HTMLInputElement).value).toBe(
    'Nightly digest and memory review',
  );
  expect((document.querySelector('input[id="hour"]') as HTMLInputElement).value).toBe('3');
  expect(document.body.textContent).toContain('previous seven local days, oldest first');
  expect(create).not.toHaveBeenCalled();
});

it('loads account History timezone and reports a failed account save independently of history reads', async () => {
  const { AssistantHistory } = await import('../src/personal-assistant');
  vi.spyOn(client, 'getHistoryPreferences').mockResolvedValue({ timezone: 'Asia/Hong_Kong' });
  vi.spyOn(client, 'getHistory').mockResolvedValue({ episodes: [], nextBefore: null });
  const save = vi.spyOn(client, 'setHistoryPreferences').mockRejectedValue(new Error('offline'));
  await act(async () => root.render(createElement(AssistantHistory, { client, onOpen: vi.fn() })));
  const input = document.querySelector('input[aria-label="History timezone"]') as HTMLInputElement;
  expect(input.value).toBe('Asia/Hong_Kong');
  expect(client.getHistory).toHaveBeenLastCalledWith(
    expect.objectContaining({ timezone: 'Asia/Hong_Kong' }),
  );
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      input,
      'Europe/London',
    );
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(save).toHaveBeenCalledWith({ timezone: 'Europe/London' });
  expect(document.body.textContent).toContain('account save failed');
});

it('shows catch-up expiry, retry timing and persisted attempt counts in Updates', async () => {
  vi.mocked(client.getInbox).mockResolvedValue({
    available: true,
    items: [
      {
        id: 'gap',
        scheduleId: 'schedule',
        title: 'Older review',
        status: 'skipped',
        reason: 'expired',
        sessionId: null,
        at: '2026-10-01T00:00:00Z',
        readAt: null,
        attempts: 0,
        retryAt: null,
      },
      {
        id: 'retry',
        scheduleId: 'schedule',
        title: 'Retry review',
        status: 'failed',
        reason: 'outcome',
        sessionId: 'run',
        at: '2026-10-24T00:00:00Z',
        readAt: null,
        attempts: 2,
        retryAt: '2026-10-24T00:10:00Z',
      },
    ],
  });
  await act(async () =>
    root.render(createElement(ScheduledTasks, { client, sessions: [], onOpen: vi.fn() })),
  );
  expect(document.body.textContent).toContain('Older catch-up dates expired (seven-day limit)');
  expect(document.body.textContent).toContain('Attempt 2');
  expect(document.body.textContent).toContain('Retry after');
});

it('offers explicit source-backed consolidation and reports missing enrollment', async () => {
  const create = vi.spyOn(client, 'createSchedule');
  await act(async () =>
    root.render(createElement(ScheduledTasks, { client, sessions: [], onOpen: vi.fn() })),
  );
  expect(document.body.textContent).toContain('Nightly memory processing is not enabled');
  const preset = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Nightly memory consolidation',
  )!;
  await act(async () => preset.click());
  expect(document.body.textContent).toContain('Enable nightly memory consolidation');
  expect(document.body.textContent).toContain('Existing Persona content is preserved');
  expect(document.body.textContent).toContain('personal declarations are saved verbatim');
  expect(document.body.textContent).toContain('Requires automatic memory');
  const merging = document.querySelector('input[id="mergeAcceptedFacts"]') as HTMLInputElement;
  expect(merging.checked).toBe(false);
  await act(async () => merging.click());
  expect(merging.checked).toBe(true);
  expect(create).not.toHaveBeenCalled();
});

it('opens executions from Run history independently of the schedule controls', async () => {
  const onOpen = vi.fn();
  vi.mocked(client.getInbox).mockResolvedValue({
    available: true,
    items: [
      {
        id: 'occurrence',
        scheduleId: 'schedule',
        title: 'Completed nightly consolidation',
        status: 'completed',
        sessionId: 'run-session',
        at: '2026-11-15T19:00:00Z',
        readAt: null,
      },
    ],
  });
  vi.spyOn(client, 'acknowledgeNotification').mockResolvedValue(undefined);
  await act(async () =>
    root.render(createElement(ScheduledTasks, { client, sessions: [], onOpen })),
  );
  expect(container.textContent).toContain('Run history');
  expect(container.textContent).toContain('do not appear in Recent sessions');
  await act(async () =>
    [...container.querySelectorAll('button')].find((b) => b.textContent === 'View run')!.click(),
  );
  expect(onOpen).toHaveBeenCalledWith('run-session');
});
it('opens the original personal Work from a pending approval update', async () => {
  const onOpen = vi.fn();
  vi.mocked(client.getInbox).mockResolvedValue({
    available: true,
    items: [
      {
        id: 'approval',
        scheduleId: null,
        title: 'Trip report',
        status: 'needs_approval',
        sessionId: 'personal-work',
        at: '2026-11-15T19:00:00Z',
        readAt: null,
      },
    ],
  });
  const ack = vi.spyOn(client, 'acknowledgeNotification').mockResolvedValue(undefined);
  await act(async () =>
    root.render(createElement(ScheduledTasks, { client, sessions: [], onOpen })),
  );
  await act(async () =>
    [...container.querySelectorAll('button')]
      .find((b) => b.textContent === 'Review approval')!
      .click(),
  );
  expect(ack).toHaveBeenCalledWith('approval');
  expect(onOpen).toHaveBeenCalledWith('personal-work');
});

it('opens a durable clarification in the original Work when notification acknowledgement fails', async () => {
  const onOpen = vi.fn();
  vi.mocked(client.getInbox).mockResolvedValue({
    available: true,
    items: [
      {
        id: 'occurrence',
        scheduleId: 'schedule',
        title: 'Completed nightly consolidation',
        status: 'needs_input',
        sessionId: 'run-session',
        at: '2026-11-15T19:00:00Z',
        readAt: null,
      },
    ],
  });
  vi.spyOn(client, 'acknowledgeNotification').mockRejectedValue(new Error('offline'));
  await act(async () =>
    root.render(
      createElement(ScheduledTasks, {
        client,
        sessions: [
          {
            sessionId: 'run-session',
            userId: 'owner',
            title: 'Report',
            kind: 'work',
            scope: 'personal',
            createdAt: '2026-11-15T19:00:00Z',
            workspaceUri: null,
            taskState: 'needs_input',
          },
        ],
        onOpen,
      }),
    ),
  );
  expect(container.textContent).toContain('Run history');
  expect(container.textContent).toContain('Waiting for your answer');
  await act(async () =>
    [...container.querySelectorAll('button')]
      .find((b) => b.textContent === 'Answer in task')!
      .click(),
  );
  expect(onOpen).toHaveBeenCalledWith('run-session');
  expect(container.textContent).toContain('Could not mark this update as read');
});

it('explains a revoked source and prepares a replacement without resuming the broken schedule', async () => {
  const create = vi.spyOn(client, 'createSchedule').mockResolvedValue(undefined);
  const resume = vi.spyOn(client, 'setScheduleEnabled');
  vi.mocked(client.getSchedules).mockResolvedValue({
    available: true,
    schedules: [
      {
        id: 'schedule',
        revision: 1,
        enabled: false,
        title: 'My nightly consolidation',
        request: 'Review my conversations',
        sourceSessionId: 'closed-source',
        consolidation: 'memory',
        mergeAcceptedFacts: true,
        timezone: 'Asia/Hong_Kong',
        timing: { kind: 'daily', hour: 3, minute: 15, weekdays: [1, 3, 5] },
        createdAt: '2026-11-15T00:00:00Z',
        nextFireAt: '2026-11-17T19:15:00Z',
      },
    ],
  });
  vi.mocked(client.getInbox).mockResolvedValue({
    available: true,
    items: [
      {
        id: 'revoked',
        scheduleId: 'schedule',
        title: 'My nightly consolidation',
        status: 'skipped',
        reason: 'access_revoked',
        sessionId: null,
        at: '2026-11-16T19:15:00Z',
        readAt: null,
      },
    ],
  });
  await act(async () =>
    root.render(
      createElement(ScheduledTasks, {
        client,
        sessions: [
          {
            sessionId: 'active-source',
            title: 'Active Work',
            kind: 'work',
            scope: 'personal',
            workspaceUri: '/workspace',
            createdAt: '2026-11-25T00:00:00Z',
          },
        ],
        onOpen: vi.fn(),
      }),
    ),
  );
  expect(container.textContent).toContain('Stopped because the source Work session was closed');
  expect(container.textContent).toContain(
    'Source Work session closed or access changed; schedule stopped',
  );
  await act(async () =>
    [...container.querySelectorAll('button')]
      .find((button) => button.textContent === 'Set up replacement')!
      .click(),
  );
  expect(document.body.textContent).toContain('The original schedule stays paused');
  expect((document.querySelector('input[id="title"]') as HTMLInputElement).value).toBe(
    'My nightly consolidation',
  );
  expect((document.querySelector('input[id="minute"]') as HTMLInputElement).value).toBe('15');
  expect((document.querySelector('input[id="sourceSessionId"]') as HTMLInputElement).value).toBe(
    '',
  );
  expect(
    (document.querySelector('input[id="mergeAcceptedFacts"]') as HTMLInputElement).checked,
  ).toBe(true);
  expect(create).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
  const select = document.querySelector('input[id="sourceSessionId"]')!;
  await act(async () => select.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  const option = [...document.querySelectorAll('.ant-select-item-option-content')].find(
    (element) => element.textContent === 'Active Work',
  )! as HTMLElement;
  await act(async () => option.click());
  await act(async () =>
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      sourceSessionId: 'active-source',
      request: 'Review my conversations',
      consolidation: 'memory',
      mergeAcceptedFacts: true,
      timezone: 'Asia/Hong_Kong',
      timing: { kind: 'daily', hour: 3, minute: 15, weekdays: [1, 3, 5] },
    }),
  );
  expect(resume).not.toHaveBeenCalled();
});
