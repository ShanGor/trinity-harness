import { useEffect, useState, type ReactElement } from 'react';
import { Alert, Button, Flex, Form, Input, Modal, Select, Table, Tag } from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import { roleSchema, type Role, type User, type UserUpdate } from '@trinity-harness/shared';

const roleLabels: Record<Role, string> = {
  admin: 'Admin',
  expert: 'Expert',
  member: 'Member',
  viewer: 'Viewer',
};

type AccountFields = {
  email: string;
  role: Role;
  password?: string;
  disabled?: boolean;
};

export function UserManagement({
  client,
  currentUserId,
  onClose,
  onReauthenticate,
}: {
  client: AcpClient;
  currentUserId: string;
  onClose: () => void;
  onReauthenticate: () => void;
}): ReactElement {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [listError, setListError] = useState(false);
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState<User | 'new' | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const account = editor === 'new' ? null : editor;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setListError(false);
    void client.listTenantUsers(controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        setUsers(value);
        setLoading(false);
      },
      () => {
        if (controller.signal.aborted) return;
        setListError(true);
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [client, reload]);

  function openEditor(user: User | 'new'): void {
    setSaveError('');
    setEditor(user);
  }

  async function save(fields: AccountFields): Promise<void> {
    if (saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const email = fields.email.trim();
      if (!account) {
        const created = await client.createTenantUser({
          email,
          password: fields.password ?? '',
          role: fields.role,
        });
        setUsers((all) => [...all, created]);
        setQuery('');
      } else {
        const changes: UserUpdate = {};
        if (email !== account.email) changes.email = email;
        if (fields.role !== account.role) changes.role = fields.role;
        if (fields.password) changes.password = fields.password;
        if (fields.disabled !== undefined && fields.disabled !== Boolean(account.disabled))
          changes.disabled = fields.disabled;
        if (Object.keys(changes).length > 0) {
          await client.updateTenantUser(account.id, changes);
          if (
            account.id === currentUserId &&
            (changes.role || changes.password || changes.disabled)
          ) {
            onReauthenticate();
            return;
          }
          const {
            email = account.email,
            role = account.role,
            disabled = account.disabled,
          } = changes;
          setUsers((all) =>
            all.map((user) => (user.id === account.id ? { ...user, email, role, disabled } : user)),
          );
        }
      }
      setEditor(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save account');
    } finally {
      setSaving(false);
    }
  }

  const shown = users.filter((user) =>
    user.email.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <Modal
      open
      title={editor === 'new' ? 'Create user' : account ? 'Edit user' : 'User management'}
      width={editor ? 520 : 740}
      footer={null}
      onCancel={() => {
        if (!saving) {
          if (editor) setEditor(null);
          else onClose();
        }
      }}
      closable={!saving}
      maskClosable={false}
    >
      {editor ? (
        <Form<AccountFields>
          key={account?.id ?? 'new'}
          layout="vertical"
          initialValues={{
            email: account?.email ?? '',
            role: account?.role ?? 'member',
            disabled: account?.disabled ?? false,
          }}
          disabled={saving}
          onFinish={save}
        >
          {saveError && <Alert type="error" showIcon message={saveError} />}
          <Form.Item
            name="email"
            label="Email"
            rules={[
              {
                required: true,
                type: 'email',
                max: 254,
                transform: (value: string) => value.trim(),
              },
            ]}
          >
            <Input type="email" autoComplete="off" maxLength={254} />
          </Form.Item>
          <Form.Item name="role" label="Role">
            <Select
              options={roleSchema.options.map((role) => ({ value: role, label: roleLabels[role] }))}
            />
          </Form.Item>
          <Form.Item
            name="password"
            label={account ? 'New password' : 'Initial password'}
            rules={[{ required: !account, min: 8, max: 200 }]}
            extra={
              account ? 'Leave blank to keep the current password.' : 'Use at least 8 characters.'
            }
          >
            <Input.Password autoComplete="new-password" maxLength={200} />
          </Form.Item>
          {account && (
            <>
              <Form.Item name="disabled" label="Status">
                <Select
                  options={[
                    { value: false, label: 'Active' },
                    { value: true, label: 'Disabled' },
                  ]}
                />
              </Form.Item>
              <p>
                Changing the role or password requires a new sign in. Disabling blocks access and
                keeps account history.
              </p>
            </>
          )}
          <Flex gap={8} justify="end">
            <Button onClick={() => setEditor(null)}>Cancel</Button>
            <Button type="primary" htmlType="submit" loading={saving}>
              {account ? 'Save changes' : 'Create user'}
            </Button>
          </Flex>
        </Form>
      ) : (
        <>
          <Flex gap={8} wrap justify="space-between" style={{ marginBottom: 12 }}>
            <Input
              aria-label="Search users by email"
              placeholder="Search by email"
              allowClear
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              style={{ width: 240, maxWidth: '100%' }}
            />
            <Flex gap={8}>
              <Button disabled={loading} onClick={() => setReload((value) => value + 1)}>
                Refresh
              </Button>
              <Button type="primary" disabled={loading} onClick={() => openEditor('new')}>
                Create user
              </Button>
            </Flex>
          </Flex>
          {listError && (
            <Alert type="error" showIcon message="Could not load users. Select Refresh to retry." />
          )}
          <Table<User>
            rowKey="id"
            size="small"
            loading={loading}
            dataSource={shown}
            scroll={{ x: 420 }}
            pagination={{ defaultPageSize: 10, hideOnSinglePage: true }}
            columns={[
              {
                title: 'Email',
                dataIndex: 'email',
                render: (email: string, user) =>
                  user.id === currentUserId ? `${email} (you)` : email,
              },
              { title: 'Role', dataIndex: 'role', render: (role: Role) => roleLabels[role] },
              {
                title: 'Status',
                render: (_, user) => (
                  <Tag color={user.disabled ? undefined : 'green'}>
                    {user.disabled ? 'Disabled' : 'Active'}
                  </Tag>
                ),
              },
              {
                title: 'Actions',
                render: (_, user) => (
                  <Button
                    type="link"
                    disabled={loading}
                    aria-label={`Edit ${user.email}`}
                    onClick={() => openEditor(user)}
                  >
                    Edit
                  </Button>
                ),
              },
            ]}
          />
        </>
      )}
    </Modal>
  );
}
