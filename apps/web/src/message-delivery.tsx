import { IntegrationSettingsModal } from './integration-settings';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Alert, App, Button, Flex, Modal, Select, Typography } from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import type { CapabilityRequest, DeliveryView, MessagePreview } from '@trinity-harness/contracts';
import { newId } from '@trinity-harness/shared';
import { toolLabels } from './tool-labels';

const stateLabels: Record<DeliveryView['state'], string> = {
  queued: 'delivery pending',
  awaiting_approval: 'awaiting sending approval',
  dispatching: 'sending',
  accepted: 'accepted by provider',
  failed: 'delivery failed',
  unknown: 'send outcome unknown',
  cancelled: 'delivery cancelled',
};
const reasonLabels: Record<CapabilityRequest['reason'], string> = {
  allowed: 'Available with current settings.',
  approval_required: 'Available; the action still needs approval.',
  account_disabled: 'Disabled in account Tool settings.',
  conversation_disabled: 'Disabled in this conversation.',
  channel_disabled: 'Disabled for incoming channel requests.',
  unsupported: 'Unavailable on this deployment.',
  integration_unavailable:
    'No usable private-message destination. Review Integrations and your default channel in Calendar preferences.',
};

export function MessageDelivery({
  client,
  sessionId,
  promptId,
  role,
  revision,
  open,
  onClose,
}: {
  client: AcpClient;
  sessionId: string;
  promptId: string;
  role: 'user' | 'assistant';
  revision?: number | undefined;
  open: boolean;
  onClose: () => void;
}): ReactElement {
  const { message } = App.useApp();
  const [integrations, setIntegrations] = useState(false);
  const [preview, setPreview] = useState<MessagePreview | null>(null);
  const [destination, setDestination] = useState<string>();
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState(false);
  const [permissionError, setPermissionError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deliveries, setDeliveries] = useState<DeliveryView[]>([]);
  const [requests, setRequests] = useState<CapabilityRequest[]>([]);
  const [refresh, setRefresh] = useState(0);
  const operation = useRef<{ destination: string; id: string } | null>(null);
  const mounted = useRef(true);
  const retryOperations = useRef(new Map<string, string>());
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (revision === undefined && !open) return;
    const abort = new AbortController();
    void Promise.allSettled([
      client.messageDeliveries(sessionId, promptId, abort.signal),
      role === 'assistant'
        ? client.capabilityRequests(sessionId, promptId, abort.signal)
        : Promise.resolve([]),
    ]).then(([delivery, capability]) => {
      if (abort.signal.aborted) return;
      setStatusError(delivery.status === 'rejected');
      setPermissionError(capability.status === 'rejected');
      if (delivery.status === 'fulfilled')
        setDeliveries(
          delivery.value.filter((d) =>
            d.kind === 'manual' ? (d.sourceRole ?? 'assistant') === role : role === 'assistant',
          ),
        );
      if (capability.status === 'fulfilled') setRequests(capability.value);
    });
    return () => abort.abort();
  }, [client, sessionId, promptId, role, revision, refresh, open]);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setPreview(null);
    setError('');
    setDestination(undefined);
    operation.current = null;
    void client
      .previewImMessage(sessionId, { promptId, role }, abort.signal)
      .then((value) => {
        if (abort.signal.aborted) return;
        setPreview(value);
        // A configured default that is unavailable never selects a different destination silently.
        const selected = value.destinations.find((d) => d.isDefault);
        setDestination(selected?.id);
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(String(cause));
      });
    return () => abort.abort();
  }, [client, sessionId, promptId, role, open, refresh]);
  const perform = async (action: () => Promise<unknown>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      if (mounted.current) setRefresh((v) => v + 1);
    } catch (cause) {
      if (mounted.current) message.error(String(cause));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const selected = preview?.destinations.find((d) => d.id === destination);
  const unsupported =
    (!!preview?.document || !!preview?.attachments?.length || !!preview?.artifacts?.length) &&
    selected?.acceptsArtifacts === false;
  return (
    <>
      {integrations && (
        <IntegrationSettingsModal
          client={client}
          onClose={() => {
            setIntegrations(false);
            setRefresh((v) => v + 1);
          }}
        />
      )}
      {statusError && (
        <Alert
          type="info"
          message="Messaging status is unavailable."
          action={<Button onClick={() => setRefresh((v) => v + 1)}>Retry status</Button>}
        />
      )}
      {permissionError && (
        <Alert
          type="info"
          message="Permission request status is unavailable."
          action={<Button onClick={() => setRefresh((v) => v + 1)}>Retry status</Button>}
        />
      )}
      {(deliveries.length > 0 || requests.length > 0) && (
        <div
          aria-label="Messaging and permissions"
          style={{ display: 'grid', gap: 8, marginTop: 8 }}
        >
          {(role === 'assistant' ? requests : []).map((request) => (
            <Alert
              key={request.requestId}
              type={request.state === 'pending' ? 'warning' : 'info'}
              showIcon
              message={
                request.state === 'pending'
                  ? request.tool === 'send_message'
                    ? 'Enable messaging to continue?'
                    : `Tool permission needed: ${toolLabels[request.tool]}`
                  : request.state === 'enabled'
                    ? 'Permission enabled · continuation accepted'
                    : request.state === 'kept_disabled'
                      ? 'Permission kept disabled · requested action remains incomplete'
                      : 'Permission request expired or superseded'
              }
              description={
                <>
                  <p>
                    {request.state === 'enabled'
                      ? 'The authenticated permission change was saved for the selected scope.'
                      : reasonLabels[request.reason]}
                  </p>
                  {request.reason === 'integration_unavailable' && (
                    <Button onClick={() => setIntegrations(true)}>Open Integrations</Button>
                  )}
                  {request.state === 'pending' && (
                    <Flex gap={8} wrap>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void perform(() =>
                            client.decideCapability(sessionId, {
                              requestId: request.requestId,
                              revision: request.revision,
                              decision: 'keep_disabled',
                            }),
                          )
                        }
                      >
                        Keep disabled
                      </Button>
                      {request.scopes.map((scope) => (
                        <Button
                          key={scope}
                          type="primary"
                          disabled={busy}
                          onClick={() =>
                            void perform(() =>
                              client.decideCapability(sessionId, {
                                requestId: request.requestId,
                                revision: request.revision,
                                decision: 'enable',
                                scope,
                              }),
                            )
                          }
                        >
                          {scope === 'task'
                            ? 'Enable and continue · this task'
                            : 'Enable in account and this task'}
                        </Button>
                      ))}
                    </Flex>
                  )}
                  <small>
                    Enabling a tool does not approve sending. Exact content and destination are
                    reviewed separately.
                  </small>
                </>
              }
            />
          ))}
          {deliveries.map((delivery) => (
            <div key={delivery.deliveryId} role="status">
              {delivery.kind === 'manual' ? 'Forwarded message' : 'Response'} ·{' '}
              {delivery.channel === 'telegram' ? 'Telegram' : 'WeChat'}{' '}
              {stateLabels[delivery.state]}
              {delivery.content && (
                <>
                  {' · '}Text: {stateLabels[delivery.content.text]}
                  {delivery.content.documents
                    ? ` · ${delivery.content.documents.count} deliverable file(s): ${stateLabels[delivery.content.documents.state]}`
                    : ' · No deliverable files included'}
                </>
              )}
              {delivery.state === 'unknown' && (
                <span> · Check the destination before sending again.</span>
              )}
              {delivery.state === 'failed' && (
                <Button
                  type="link"
                  disabled={busy}
                  onClick={() =>
                    void perform(() =>
                      (async () => {
                        const operationId =
                          retryOperations.current.get(delivery.deliveryId) ?? newId();
                        retryOperations.current.set(delivery.deliveryId, operationId);
                        await client.retryImDelivery(sessionId, delivery.deliveryId, operationId);
                        retryOperations.current.delete(delivery.deliveryId);
                      })(),
                    )
                  }
                >
                  Retry delivery
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <Modal
        title="Send to IM"
        open={open}
        onCancel={() => {
          if (!busy) onClose();
        }}
        onOk={() => {
          if (!preview || !destination || unsupported) return;
          if (operation.current?.destination !== destination)
            operation.current = { destination, id: newId() };
          const operationId = operation.current.id;
          void perform(async () => {
            await client.sendImMessage(sessionId, {
              operationId,
              source: preview.source,
              destination,
            });
            message.success(
              'Saved for delivery. Provider acceptance will appear in the conversation.',
            );
            onClose();
          });
        }}
        okText="Send"
        confirmLoading={busy}
        okButtonProps={{ disabled: !selected || unsupported }}
        cancelButtonProps={{ disabled: busy }}
      >
        {error && <Alert type="error" message={error} />}
        {preview && (
          <>
            <Select
              aria-label="IM destination"
              style={{ width: '100%' }}
              placeholder="Select your verified destination"
              value={destination}
              onChange={setDestination}
              options={preview.destinations.map((d) => ({
                value: d.id,
                label: `${d.channel === 'telegram' ? 'Telegram' : 'WeChat'} · verified private chat${d.isDefault ? ' (default)' : ''}`,
              }))}
            />
            {!preview.destinations.length && (
              <Alert
                type="info"
                message="Connect an IM destination and enable private-message consent in account Integrations."
                action={<Button onClick={() => setIntegrations(true)}>Open Integrations</Button>}
              />
            )}
            <Typography.Paragraph
              style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}
            >
              {preview.text}
            </Typography.Paragraph>
            {preview.attachments?.map((file, index) => (
              <p key={index}>
                Attachment: <strong>{file.filename}</strong> · {file.size} bytes · {file.mimeType}
              </p>
            ))}
            {preview.artifacts?.map((path) => (
              <p key={path}>
                Workspace file at delivery: <strong>{path}</strong>
              </p>
            ))}
            {preview.document && (
              <p>
                Attachment: <strong>{preview.document.filename}</strong> · existing complete
                document
              </p>
            )}
            {preview.document && (
              <details>
                <summary>Review attachment source</summary>
                <pre style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
                  {preview.document.content}
                </pre>
              </details>
            )}
            {unsupported && (
              <Alert type="warning" message="Choose a destination that supports sending files." />
            )}
            <Typography.Text type="secondary">
              Send authorizes this exact message to your selected private destination. No model call
              is needed.
            </Typography.Text>
          </>
        )}
      </Modal>
    </>
  );
}
