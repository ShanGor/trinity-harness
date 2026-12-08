import { toolLabels } from './tool-labels';
import { useEffect, useId, useState, type ReactElement } from 'react';
import { MoreOutlined } from '@ant-design/icons';
import {
  Alert,
  Badge,
  Button,
  Dropdown,
  Flex,
  Input,
  Modal,
  Skeleton,
  Switch,
  Typography,
} from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import {
  telegramTokenSchema,
  configurableToolSchema,
  type ToolPreferences,
  type TelegramPairing,
  type TelegramPreferences,
  type TelegramSettings as TelegramConnectionSettings,
} from '@trinity-harness/shared';

export type TelegramStatus = TelegramConnectionSettings['status'] | 'loading' | 'unavailable';

function Preference({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange(value: boolean): void;
}): ReactElement {
  const id = useId();
  return (
    <div className="integration-preference">
      <div>
        <label htmlFor={id}>{label}</label>
        {description && (
          <div id={`${id}-description`} className="integration-preference-description">
            {description}
          </div>
        )}
      </div>
      <Switch
        id={id}
        aria-label={label}
        aria-describedby={description ? `${id}-description` : undefined}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

export function TelegramSettings({
  client,
  onStatus,
}: {
  client: AcpClient;
  onStatus(status: TelegramStatus): void;
}): ReactElement {
  const [settings, setSettings] = useState<TelegramConnectionSettings>();
  const [accountTools, setAccountTools] = useState<ToolPreferences>();
  const [accountToolsError, setAccountToolsError] = useState(false);
  const [pairing, setPairing] = useState<TelegramPairing>();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    void client
      .getTelegramSettings(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setSettings(value);
      })
      .catch((cause: unknown) => {
        if (!abort.signal.aborted)
          setError(cause instanceof Error ? cause.message : 'Could not load Telegram settings.');
      });
    void client
      .getToolPreferences(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) {
          setAccountTools(value);
          setAccountToolsError(false);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) setAccountToolsError(true);
      });
    return () => abort.abort();
  }, [client, reload]);

  const status = settings?.status ?? (error ? 'unavailable' : 'loading');
  useEffect(() => onStatus(status), [onStatus, status]);

  async function perform(action: () => Promise<void>): Promise<void> {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update Telegram settings.');
    } finally {
      setBusy(false);
    }
  }

  function save(preferences: TelegramPreferences): void {
    if (settings?.status !== 'connected') return;
    void perform(async () => {
      await client.setTelegramPreferences(preferences);
      setSettings({ ...settings, preferences });
    });
  }

  function disconnect(): void {
    void perform(async () => {
      await client.disconnectTelegram();
      setConfirmDisconnect(false);
      setPairing(undefined);
      setSettings({ status: 'disconnected' });
    });
  }

  return (
    <Flex vertical gap="middle">
      <div className="integration-panel-header">
        <div>
          <Typography.Title level={4}>Telegram</Typography.Title>
          {settings?.status === 'connected' ? (
            <Flex gap="small" align="center" wrap>
              <Badge status="success" text="Connected" />
              <Typography.Link
                href={`https://t.me/${settings.botName}`}
                target="_blank"
                rel="noreferrer"
              >
                @{settings.botName}
              </Typography.Link>
            </Flex>
          ) : (
            <Typography.Text type="secondary">
              Chat with Trinity and receive Work updates.
            </Typography.Text>
          )}
        </div>
        {settings?.status === 'connected' && (
          <Dropdown
            trigger={['click']}
            menu={{
              items: [{ key: 'disconnect', label: 'Disconnect Telegram…', danger: true }],
              onClick: () => setConfirmDisconnect(true),
            }}
          >
            <Button
              type="text"
              icon={<MoreOutlined />}
              aria-label="Telegram connection actions"
              disabled={busy}
            />
          </Dropdown>
        )}
      </div>
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            !settings ? (
              <Button
                size="small"
                onClick={() => {
                  setError('');
                  setReload(reload + 1);
                }}
              >
                Retry
              </Button>
            ) : undefined
          }
        />
      )}
      {!settings && !error && <Skeleton active title={false} paragraph={{ rows: 3 }} />}

      {settings?.status === 'disconnected' && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !telegramTokenSchema.safeParse(token.trim()).success) return;
            void perform(async () => {
              const result = await client.beginTelegramPairing(token.trim());
              setToken('');
              setPairing(result);
              setSettings({
                status: 'pending',
                botName: result.botName,
                expiresAt: result.expiresAt,
              });
            });
          }}
        >
          <Flex vertical gap="small" align="start">
            <Typography.Text>
              Create a dedicated bot with @BotFather, then paste its token.
            </Typography.Text>
            <Input.Password
              aria-label="Telegram bot token"
              autoComplete="off"
              maxLength={117}
              disabled={busy}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <Button
              type="primary"
              htmlType="submit"
              loading={busy}
              disabled={!telegramTokenSchema.safeParse(token.trim()).success}
            >
              Connect Telegram
            </Button>
          </Flex>
        </form>
      )}

      {settings?.status === 'pending' && (
        <>
          <Typography.Text>
            Pair @{settings.botName} by pressing Start in its private Telegram chat.
          </Typography.Text>
          <Typography.Text type="secondary">
            Pairing expires at {new Date(settings.expiresAt).toLocaleTimeString()}. If you lost the
            link, cancel and start again.
          </Typography.Text>
          <Flex wrap gap="small">
            {pairing && (
              <Button
                type="primary"
                href={`https://t.me/${pairing.botName}?start=${pairing.code}`}
                target="_blank"
                rel="noreferrer"
              >
                Open Telegram
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={() =>
                void perform(async () => {
                  const result = await client.getTelegramSettings();
                  if (result.status !== 'pending') setPairing(undefined);
                  setSettings(result);
                })
              }
            >
              Check pairing status
            </Button>
            <Button type="text" disabled={busy} onClick={disconnect}>
              Cancel pairing
            </Button>
          </Flex>
        </>
      )}

      {settings?.status === 'connected' && (
        <>
          <section className="integration-section" aria-label="Telegram tools">
            <Typography.Title level={5}>Tools</Typography.Title>
            <Preference
              label="Public web search"
              checked={Boolean(
                settings.preferences.allowPublicResearch &&
                !accountTools?.disabledTools.includes('browser'),
              )}
              disabled={busy || !accountTools || accountTools.disabledTools.includes('browser')}
              onChange={(allowPublicResearch) =>
                save({ ...settings.preferences, allowPublicResearch })
              }
              description={
                accountTools?.disabledTools.includes('browser')
                  ? 'Disabled in account Tool settings.'
                  : settings.publicResearchAvailable === false
                    ? 'The Web Research API is unavailable for this account.'
                    : 'Search and read public sources via the Web Research API. Provider charges may apply.'
              }
            />
            <details className="integration-tool-list">
              <summary>Account tool permissions</summary>
              <Typography.Paragraph type="secondary">
                Account and conversation restrictions still apply. Approve tool requests in the web
                app.
              </Typography.Paragraph>
              {accountToolsError && (
                <Alert
                  type="warning"
                  showIcon
                  message="Could not load account tool permissions."
                  action={
                    <Button size="small" onClick={() => setReload(reload + 1)}>
                      Retry
                    </Button>
                  }
                />
              )}
              {configurableToolSchema.options.map((name) => {
                const accountDenied = accountTools?.disabledTools.includes(name) === true;
                const enabled = settings.preferences.enabledTools ?? [];
                return (
                  <Preference
                    key={name}
                    label={toolLabels[name]}
                    checked={!accountDenied && (name === 'send_message' || enabled.includes(name))}
                    disabled={busy || !accountTools || (accountDenied && name !== 'send_message')}
                    description={
                      name === 'send_message'
                        ? 'Inherits account Tool settings in Chat and Work. Each send needs approval and destination consent.'
                        : accountDenied
                          ? 'Disabled in account Tool settings.'
                          : name === 'browser'
                            ? 'Read and navigate in the configured browser, including signed-in pages.'
                            : ''
                    }
                    onChange={(allow) => {
                      if (name === 'send_message' && accountTools) {
                        const next = {
                          disabledTools: allow
                            ? accountTools.disabledTools.filter((t) => t !== name)
                            : [...accountTools.disabledTools, name],
                        };
                        void perform(async () => {
                          await client.setToolPreferences(next);
                          setAccountTools(next);
                        });
                        return;
                      }
                      save({
                        ...settings.preferences,
                        enabledTools: allow
                          ? [...enabled, name]
                          : enabled.filter((entry) => entry !== name),
                      });
                    }}
                  />
                );
              })}
            </details>
          </section>
          <section className="integration-section" aria-label="Telegram Work delivery">
            <Typography.Title level={5}>Work delivery</Typography.Title>
            <Preference
              label="Work notifications"
              description="Get updates when a Work task needs attention or finishes."
              checked={settings.preferences.notifications}
              disabled={busy}
              onChange={(notifications) =>
                save({
                  ...settings.preferences,
                  notifications,
                  receiveReplies: notifications && settings.preferences.receiveReplies,
                })
              }
            />
            <Preference
              label="Replies to Work questions"
              description="Reply in Telegram to resume the task. Requires Work notifications."
              checked={settings.preferences.receiveReplies}
              disabled={busy || !settings.preferences.notifications}
              onChange={(receiveReplies) => save({ ...settings.preferences, receiveReplies })}
            />
            <Preference
              label="Agent messages"
              description="Allow approved private messages. Choose the default channel in Calendar preferences."
              checked={settings.preferences.allowAgentMessages}
              disabled={busy}
              onChange={(allowAgentMessages) =>
                save({ ...settings.preferences, allowAgentMessages })
              }
            />
          </section>
        </>
      )}

      {settings?.status === 'connected' && (
        <Modal
          open={confirmDisconnect}
          title="Disconnect Telegram?"
          okText="Disconnect Telegram"
          okButtonProps={{ danger: true }}
          cancelText="Keep connected"
          confirmLoading={busy}
          onCancel={() => {
            if (!busy) setConfirmDisconnect(false);
          }}
          onOk={disconnect}
        >
          <Typography.Paragraph>
            Trinity will stop replying to this bot and sending Work updates. Your Telegram
            conversation history stays in Trinity.
          </Typography.Paragraph>
          {error && <Alert type="error" showIcon message={error} />}
        </Modal>
      )}
    </Flex>
  );
}
