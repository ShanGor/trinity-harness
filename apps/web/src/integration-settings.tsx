import { useState, type CSSProperties, type ReactElement } from 'react';
import { RightOutlined, SendOutlined, WechatOutlined } from '@ant-design/icons';
import { Badge, Flex, Modal, Typography, theme } from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import { TelegramSettings, type TelegramStatus } from './telegram-settings';
import './integration-settings.css';

const channels = [
  { id: 'telegram', name: 'Telegram', icon: SendOutlined },
  { id: 'wechat', name: 'WeChat', icon: WechatOutlined },
] as const;

export function IntegrationSettingsModal({
  client,
  onClose,
}: {
  client: AcpClient;
  onClose(): void;
}): ReactElement {
  const [selected, setSelected] = useState<(typeof channels)[number]['id']>('telegram');
  const [telegram, setTelegram] = useState<TelegramStatus>('loading');
  const { token } = theme.useToken();
  const palette = {
    '--integrations-border': token.colorBorderSecondary,
    '--integrations-muted': token.colorTextSecondary,
    '--integrations-hover': token.controlItemBgHover,
    '--integrations-selected': token.controlItemBgActive,
    '--integrations-accent': token.colorPrimary,
    '--integrations-telegram': token.colorInfoText,
    '--integrations-telegram-bg': token.colorInfoBg,
    '--integrations-wechat': token.colorSuccessText,
    '--integrations-wechat-bg': token.colorSuccessBg,
  } as CSSProperties;

  return (
    <Modal
      open
      centered
      title="Integrations"
      onCancel={onClose}
      footer={null}
      width={760}
      styles={{ body: { maxHeight: '72dvh', overflowY: 'auto' } }}
    >
      <div className="integration-settings" style={palette}>
        <nav className="integration-channels" aria-label="Channels">
          {channels.map(({ id, name, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className="integration-channel"
              aria-pressed={selected === id}
              aria-controls={`integration-${id}`}
              onClick={() => setSelected(id)}
            >
              <span className={`integration-icon integration-icon-${id}`} aria-hidden="true">
                <Icon />
              </span>
              <span className="integration-channel-label">
                <strong>{name}</strong>
                <span>
                  {id === 'wechat'
                    ? 'Admin setup'
                    : {
                        unavailable: 'Unavailable',
                        loading: 'Checking connection…',
                        disconnected: 'Not connected',
                        pending: 'Pairing in progress',
                        connected: 'Connected',
                      }[telegram]}
                </span>
              </span>
              <RightOutlined className="integration-chevron" aria-hidden="true" />
            </button>
          ))}
        </nav>
        <section
          id="integration-telegram"
          className="integration-panel"
          aria-label="Telegram settings"
          hidden={selected !== 'telegram'}
        >
          <TelegramSettings client={client} onStatus={setTelegram} />
        </section>
        <section
          id="integration-wechat"
          className="integration-panel"
          aria-label="WeChat settings"
          hidden={selected !== 'wechat'}
        >
          <Flex vertical gap="middle">
            <div className="integration-panel-header">
              <Typography.Title level={4}>WeChat</Typography.Title>
              <Badge status="default" text="Admin setup" />
            </div>
            <Typography.Paragraph type="secondary">
              An administrator can connect a private WeChat chat to receive Work updates, answer
              Work questions, and receive approved agent messages.
            </Typography.Paragraph>
            <Typography.Paragraph>
              Ask your Trinity administrator to pair your WeChat chat and set its permissions.
            </Typography.Paragraph>
          </Flex>
        </section>
      </div>
    </Modal>
  );
}
