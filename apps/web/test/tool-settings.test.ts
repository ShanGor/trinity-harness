// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AcpClient } from '@trinity-harness/client-acp';
import { parsePermissionPolicy } from '@trinity-harness/shared';
import { ToolSettingsModal } from '../src/tool-settings';

let root: Root;
let container: HTMLDivElement;
let client: AcpClient;
const close = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => computed(element));
  client = new AcpClient();
  vi.spyOn(client, 'getToolPreferences').mockResolvedValue({ disabledTools: [] });
  vi.spyOn(client, 'setToolPreferences').mockImplementation(async (value) => value);
  vi.spyOn(client, 'getWebResearchPreference').mockResolvedValue({
    preference: 'browser',
    apiAvailable: true,
    unavailableReason: null,
  });
  vi.spyOn(client, 'setWebResearchPreference').mockImplementation(async (preference) => ({
    preference,
    apiAvailable: true,
    unavailableReason: null,
  }));
  vi.spyOn(client, 'setSessionPolicy').mockResolvedValue();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  close.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render(sessionId?: string): Promise<void> {
  await act(async () =>
    root.render(
      createElement(ToolSettingsModal, {
        client,
        onClose: close,
        ...(sessionId ? { sessionId } : {}),
      }),
    ),
  );
}
async function save(): Promise<void> {
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent === 'Save tools',
  )!;
  await act(async () => button.click());
}
it('persists owner opt-outs only on save', async () => {
  await render();
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Browser"]')!.click(),
  );
  expect(client.setToolPreferences).not.toHaveBeenCalled();
  await save();
  expect(client.setToolPreferences).toHaveBeenCalledWith({ disabledTools: ['browser'] });
  expect(close).toHaveBeenCalled();
});
it('preserves session policy and prevents account-disabled tools from being enabled', async () => {
  vi.mocked(client.getToolPreferences).mockResolvedValue({ disabledTools: ['browser'] });
  vi.spyOn(client, 'getSessionSettings').mockResolvedValue({
    sessionId: 's',
    userId: 'u',
    title: '',
    createdAt: '',
    workspaceUri: '/ws',
    scope: 'personal',
    policy: 'read-only',
    canChangePolicy: true,
  });
  await render('s');
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Browser"]')!.disabled).toBe(true);
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[aria-label="Calendar"]')!.click(),
  );
  await save();
  const policy = parsePermissionPolicy(vi.mocked(client.setSessionPolicy).mock.calls[0]![1]);
  expect(policy.tools).toMatchObject({ bash: 'denied', calendar: 'denied', write_file: 'ask' });
});
it('requires reload after an unconfirmed save', async () => {
  vi.mocked(client.setToolPreferences).mockRejectedValueOnce(new Error('lost reply'));
  await render();
  await save();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Could not confirm');
  expect(
    [...document.querySelectorAll('button')].find((item) => item.textContent === 'Save tools')!
      .disabled,
  ).toBe(true);
  expect(close).not.toHaveBeenCalled();
});
