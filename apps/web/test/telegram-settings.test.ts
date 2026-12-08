// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AcpClient } from '@trinity-harness/client-acp';
import { IntegrationSettingsModal } from '../src/integration-settings';

it('switches between channels and disconnects only after confirmation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const style = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => style(element));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const client = new AcpClient();
  const preferences = { notifications: false, receiveReplies: false, allowAgentMessages: false };
  vi.spyOn(client, 'getTelegramSettings').mockResolvedValue({
    status: 'connected',
    botName: 'fixture_bot',
    preferences,
  });
  vi.spyOn(client, 'getToolPreferences').mockResolvedValue({ disabledTools: ['bash'] });
  const save = vi.spyOn(client, 'setTelegramPreferences').mockResolvedValue();
  const disconnect = vi.spyOn(client, 'disconnectTelegram').mockResolvedValue();

  try {
    await act(async () =>
      root.render(createElement(IntegrationSettingsModal, { client, onClose: vi.fn() })),
    );
    const button = (label: string): HTMLButtonElement => {
      const result = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (item) =>
          !item.closest('[hidden]') &&
          (item.getAttribute('aria-label') === label || item.textContent?.trim() === label),
      );
      expect(result, label).toBeDefined();
      return result!;
    };
    expect(document.body.textContent).toContain('@fixture_bot');
    const wechat = [...document.querySelectorAll('nav button')].find((item) =>
      item.textContent?.includes('WeChat'),
    ) as HTMLButtonElement;
    await act(async () => wechat.click());
    expect(document.querySelector('#integration-telegram')?.hasAttribute('hidden')).toBe(true);
    expect(document.querySelector('#integration-wechat')?.hasAttribute('hidden')).toBe(false);
    await act(async () => document.querySelector<HTMLButtonElement>('nav button')?.click());

    expect(button('Replies to Work questions').disabled).toBe(true);
    await act(async () => button('Public web search').click());
    expect(save).toHaveBeenCalledWith({ ...preferences, allowPublicResearch: true });
    await act(async () => button('Work notifications').click());
    expect(save).toHaveBeenCalledWith({
      ...preferences,
      notifications: true,
      allowPublicResearch: true,
    });
    expect(button('Replies to Work questions').disabled).toBe(false);
    const toolOptions = [...document.querySelectorAll('summary')].find(
      (item) => item.textContent === 'Account tool permissions',
    );
    await act(async () => toolOptions?.click());
    expect(button('Run commands').disabled).toBe(true);
    expect(button('Send private channel messages').disabled).toBe(false);
    await act(async () => button('Read workspace files').click());
    expect(save).toHaveBeenLastCalledWith({
      ...preferences,
      notifications: true,
      allowPublicResearch: true,
      enabledTools: ['read_file'],
    });
    await act(async () => button('Telegram connection actions').click());
    const disconnectMenu = () =>
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (item) => item.textContent === 'Disconnect Telegram…',
      );
    await act(async () => disconnectMenu()?.click());
    expect(disconnect).not.toHaveBeenCalled();
    await act(async () => button('Keep connected').click());
    expect(disconnect).not.toHaveBeenCalled();
    await act(async () => button('Telegram connection actions').click());
    await act(async () => disconnectMenu()?.click());
    await act(async () => button('Disconnect Telegram').click());
    expect(disconnect).toHaveBeenCalledOnce();
    expect(document.querySelector('[aria-label="Telegram bot token"]')).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
