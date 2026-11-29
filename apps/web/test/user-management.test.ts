// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AcpClient } from '@trinity-harness/client-acp';
import type { User } from '@trinity-harness/shared';
import { UserManagement } from '../src/user-management';

it('creates an account from the directory and edits it without resending its password', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }));
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => computed(element));

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const client = new AcpClient();
  const admin: User = {
    id: crypto.randomUUID(),
    tenantId: crypto.randomUUID(),
    email: 'admin@example.com',
    role: 'admin',
    createdAt: new Date(0).toISOString(),
  };
  const member: User = {
    ...admin,
    id: crypto.randomUUID(),
    email: 'member@example.com',
    role: 'member',
  };
  vi.spyOn(client, 'listTenantUsers').mockResolvedValue([admin]);
  const createUser = vi.spyOn(client, 'createTenantUser').mockResolvedValue(member);
  const updateUser = vi.spyOn(client, 'updateTenantUser').mockResolvedValue();
  const click = async (label: string): Promise<void> => {
    const button = [...document.querySelectorAll('button')].find(
      (element) => element.getAttribute('aria-label') === label || element.textContent === label,
    );
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  const input = async (type: string, value: string): Promise<void> => {
    const field = document.querySelector<HTMLInputElement>(`input[type="${type}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  try {
    await act(async () =>
      root.render(
        createElement(UserManagement, {
          client,
          currentUserId: admin.id,
          onClose: vi.fn(),
          onReauthenticate: vi.fn(),
        }),
      ),
    );
    await click('Create user');
    await input('email', member.email);
    await input('password', 'initial-password');
    await click('Create user');
    expect(createUser).toHaveBeenCalledWith({
      email: member.email,
      password: 'initial-password',
      role: 'member',
    });
    await click(`Edit ${member.email}`);
    expect(document.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe('');
    await input('email', 'updated@example.com');
    await click('Save changes');
    expect(updateUser).toHaveBeenCalledWith(member.id, { email: 'updated@example.com' });
    expect(document.body.textContent).toContain('updated@example.com');
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
