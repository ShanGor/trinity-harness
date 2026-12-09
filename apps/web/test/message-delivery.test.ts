// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from 'antd';
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { AcpClient } from '@trinity-harness/client-acp';
import { applyTimelineEvent } from '../src/chat-items';
import { MessageControls } from '../src/message-controls';
import type { CapabilityRequest, DeliveryView } from '@trinity-harness/contracts';

async function setup(
  requests: CapabilityRequest[] = [],
  deliveries: DeliveryView[] = [],
  permissionUnavailable = false,
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const style = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => style(element));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const client = new AcpClient();
  const promptId = randomUUID();
  const sessionId = randomUUID();
  const destination = randomUUID();
  vi.spyOn(client, 'messageDeliveries').mockResolvedValue(deliveries);
  const capabilities = vi.spyOn(client, 'capabilityRequests');
  if (permissionUnavailable) capabilities.mockRejectedValue(new Error('Unavailable'));
  else capabilities.mockResolvedValue(requests);
  const preview = vi.spyOn(client, 'previewImMessage').mockResolvedValue({
    source: { promptId, role: 'assistant' },
    text: 'Report summary',
    document: {
      filename: 'full-report.html',
      sourceFormat: 'html',
      content: '<h1>Existing report</h1>',
    },
    destinations: [
      { id: destination, channel: 'telegram', acceptsArtifacts: true, isDefault: true },
    ],
  });
  const send = vi.spyOn(client, 'sendImMessage').mockResolvedValue({
    deliveryId: randomUUID(),
    promptId,
    kind: 'manual',
    channel: 'telegram',
    state: 'queued',
  });
  const decide = vi.spyOn(client, 'decideCapability').mockResolvedValue();
  const item = {
    key: 'answer',
    messageId: randomUUID(),
    role: 'assistant' as const,
    content: 'Report summary',
    streaming: false,
    final: true,
    tools: [],
    attachments: [],
    messagingRevision: 1,
  };
  await act(async () =>
    root.render(
      createElement(
        App,
        {},
        createElement(MessageControls, {
          client,
          sessionId,
          item,
          prompt: {
            ...item,
            key: 'user',
            role: 'user',
            messageId: promptId,
            content: 'Create a report',
          },
          editable: false,
          busy: false,
          onEvent: vi.fn(),
        }),
      ),
    ),
  );
  const button = (label: string): HTMLButtonElement => {
    const result = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label,
    );
    expect(result, label).toBeDefined();
    return result!;
  };
  return {
    client,
    root,
    container,
    promptId,
    sessionId,
    destination,
    preview,
    send,
    decide,
    button,
    dispose: async () => {
      await act(async () => root.unmount());
      container.remove();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}

describe('message delivery controls', () => {
  it('opens Send to IM from More, reviews existing content and submits only immutable references', async () => {
    const f = await setup();
    try {
      await act(async () => f.button('More response actions').click());
      const entry = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (e) => e.textContent === 'Send to IM',
      );
      expect(entry).toBeDefined();
      await act(async () => entry!.click());
      expect(f.preview).toHaveBeenCalledWith(
        f.sessionId,
        { promptId: f.promptId, role: 'assistant' },
        expect.any(AbortSignal),
      );
      expect(document.body.textContent).toContain('Report summary');
      expect(document.body.textContent).toContain('full-report.html');
      expect(document.body.textContent).toContain('Existing report');
      await act(async () => f.button('Send').click());
      expect(f.send).toHaveBeenCalledWith(f.sessionId, {
        operationId: expect.any(String),
        source: { promptId: f.promptId, role: 'assistant' },
        destination: f.destination,
      });
      expect(JSON.stringify(f.send.mock.calls)).not.toContain('Existing report');
    } finally {
      await f.dispose();
    }
  });

  it.each(['Keep disabled', 'Enable and continue · this task'])(
    'persists the trusted %s choice without sending a message',
    async (choice) => {
      const request: CapabilityRequest = {
        requestId: randomUUID(),
        promptId: randomUUID(),
        tool: 'send_message',
        reason: 'conversation_disabled',
        revision: 'revision',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        scopes: ['task'],
        state: 'pending',
      };
      const f = await setup([request]);
      try {
        expect(document.body.textContent).toContain('Disabled in this conversation.');
        await act(async () => f.button(choice).click());
        expect(f.decide).toHaveBeenCalledWith(f.sessionId, {
          requestId: request.requestId,
          revision: 'revision',
          decision: choice === 'Keep disabled' ? 'keep_disabled' : 'enable',
          ...(choice === 'Keep disabled' ? {} : { scope: 'task' }),
        });
        expect(f.send).not.toHaveBeenCalled();
      } finally {
        await f.dispose();
      }
    },
  );

  it('shows provider acceptance accurately and never offers to retry unknown effects', async () => {
    const f = await setup(
      [],
      [
        {
          deliveryId: randomUUID(),
          promptId: randomUUID(),
          channel: 'telegram',
          kind: 'agent',
          state: 'accepted',
        },
        {
          deliveryId: randomUUID(),
          promptId: randomUUID(),
          channel: 'telegram',
          kind: 'agent',
          state: 'unknown',
        },
      ],
    );
    try {
      expect(document.body.textContent).toContain('accepted by provider');
      expect(document.body.textContent).toContain('send outcome unknown');
      expect(document.body.textContent).not.toContain('Retry delivery');
    } finally {
      await f.dispose();
    }
  });
});

it('keeps accepted delivery status separate from unavailable permission requests', async () => {
  const f = await setup(
    [],
    [
      {
        deliveryId: randomUUID(),
        promptId: randomUUID(),
        channel: 'telegram',
        kind: 'agent',
        state: 'accepted',
      },
    ],
    true,
  );
  try {
    expect(document.body.textContent).toContain('accepted by provider');
    expect(document.body.textContent).toContain('Permission request status is unavailable.');
    expect(document.body.textContent).not.toContain('Messaging status is unavailable.');
  } finally {
    await f.dispose();
  }
});

it.each([0, 1])('distinguishes text acceptance from %s deliverable files', async (count) => {
  const f = await setup(
    [],
    [
      {
        deliveryId: randomUUID(),
        promptId: randomUUID(),
        channel: 'telegram',
        kind: 'reply',
        state: 'accepted',
        content: {
          text: 'accepted',
          ...(count ? { documents: { count, state: 'accepted' as const } } : {}),
        },
      },
    ],
  );
  try {
    expect(document.body.textContent).toContain('Text: accepted by provider');
    expect(document.body.textContent).toContain(
      count ? '1 deliverable file(s): accepted by provider' : 'No deliverable files included',
    );
  } finally {
    await f.dispose();
  }
});

it('does not attach an off-page delivery receipt to an unrelated assistant response', () => {
  const items = [
    {
      key: 'other',
      role: 'assistant' as const,
      content: 'Other response',
      streaming: false,
      tools: [],
      attachments: [],
    },
  ];
  expect(
    applyTimelineEvent(items, {
      type: 'message/delivery',
      sessionId: randomUUID(),
      delivery: {
        deliveryId: randomUUID(),
        promptId: randomUUID(),
        channel: 'telegram',
        kind: 'reply',
        state: 'accepted',
      },
    }),
  ).toBe(items);
});
