import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Alert, Button, Flex, Input, Radio, Select, Switch, Typography } from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import {
  newId,
  type LlmProviderSettingsResponse,
  type WebResearchProviderPreference,
  type WebResearchSessionPreference,
} from '@trinity-harness/shared';

const descriptions: Record<WebResearchProviderPreference, string> = {
  auto: 'Public text search and reading prefer DeepSeek and may incur retrieval charges. If a DeepSeek error allows the browser to continue, execution activity shows the reason before trying it. Images, signed-in pages, interaction, and rendered export use the browser.',
  api: 'Search and page fetching use DeepSeek and may incur retrieval charges. Results contain summaries and Markdown, not images or a fully rendered page. Browser-specific operations remain available.',
  browser:
    'Search and reading use the authorized browser. Queries and URLs are not sent to DeepSeek. Rendering, screenshots, and currently capturable images remain available.',
};

export function WebResearchPreferenceOptions({
  value,
  onChange,
  disabled,
  apiAvailable,
  session = false,
}: {
  value: WebResearchSessionPreference;
  onChange(value: WebResearchSessionPreference): void;
  disabled: boolean;
  apiAvailable: boolean;
  session?: boolean;
}): ReactElement {
  return (
    <>
      <Radio.Group
        aria-label="Web research provider"
        optionType="button"
        buttonStyle="solid"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as WebResearchSessionPreference)}
        options={[
          ...(session ? [{ value: 'inherit', label: 'Account default' }] : []),
          { value: 'auto', label: 'Automatic' },
          { value: 'api', label: 'Search API', disabled: !apiAvailable },
          { value: 'browser', label: 'Browser' },
        ]}
      />
      <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
        {value === 'inherit'
          ? 'Follow the account default. Historical accounts default to Browser.'
          : descriptions[value]}
      </Typography.Paragraph>
      <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
        When Automatic or Search API uses DeepSeek, it sends generated queries and requested URLs.
        It does not send cookies, browser profiles, original conversation text, or attachments.
        Browser search sends queries to Google and browser reading visits the destination and its
        page resources.
      </Typography.Paragraph>
    </>
  );
}

export function WebResearchSessionSettings({
  client,
  sessionId,
  readOnly,
}: {
  client: AcpClient;
  sessionId: string;
  readOnly: boolean;
}): ReactElement {
  type Response = Awaited<ReturnType<AcpClient['getWebResearchSessionPreference']>>;
  const [current, setCurrent] = useState<Response | undefined>(undefined);
  const [draft, setDraft] = useState<WebResearchSessionPreference>('inherit');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [version, setVersion] = useState(0);
  const operation = useRef<{ preference: WebResearchSessionPreference; id: string } | undefined>(
    undefined,
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setNotice('');
    setBlocked(false);
    operation.current = undefined;
    void client
      .getWebResearchSessionPreference(sessionId, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setCurrent(value);
        setDraft(value.preference);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Could not load web research settings.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [client, sessionId, version]);

  async function save(): Promise<void> {
    if (!current || readOnly || saving || blocked) return;
    setSaving(true);
    setError('');
    setNotice('');
    let latest: Response;
    try {
      latest = await client.getWebResearchSessionPreference(sessionId);
      setCurrent(latest);
      if (latest.preference !== current.preference) {
        setDraft(latest.preference);
        setError(
          'Web research preference changed elsewhere. Review the fresh value before saving.',
        );
        setSaving(false);
        return;
      }
      if (draft === 'api' && !latest.apiAvailable) {
        setError(latest.unavailableReason ?? 'DeepSeek web research is unavailable.');
        setSaving(false);
        return;
      }
    } catch {
      setError('Could not refresh web research settings. No change was submitted.');
      setSaving(false);
      return;
    }
    try {
      if (operation.current?.preference !== draft)
        operation.current = { preference: draft, id: newId() };
      const saved = await client.setWebResearchSessionPreference(
        sessionId,
        latest.expectedLastSeq,
        draft,
        operation.current.id,
      );
      setCurrent(saved);
      setDraft(saved.preference);
      setNotice('Web research preference saved for subsequent requests.');
    } catch (cause) {
      setBlocked(true);
      setError(
        `${cause instanceof Error ? cause.message : 'Could not confirm the save.'} Reload before trying again.`,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Session web research settings" style={{ marginTop: 24 }}>
      <Typography.Title level={5}>Web research</Typography.Title>
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={() => setVersion((value) => value + 1)}>Reload</Button>}
        />
      )}
      {notice && <Alert type="success" showIcon message={notice} />}
      <WebResearchPreferenceOptions
        session
        value={draft}
        disabled={loading || saving || blocked || readOnly || !current}
        apiAvailable={current?.apiAvailable ?? false}
        onChange={(value) => {
          setDraft(value);
          setNotice('');
        }}
      />
      {current && (
        <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
          Account default: {current.accountDefault}. Effective for this conversation:{' '}
          {current.effective}.
        </Typography.Paragraph>
      )}
      {!current?.apiAvailable && current?.unavailableReason && (
        <Alert type="info" showIcon message={current.unavailableReason} />
      )}
      {!readOnly && (
        <Button
          type="primary"
          loading={saving}
          disabled={!current || loading || blocked || draft === current.preference}
          onClick={() => void save()}
        >
          Save web research
        </Button>
      )}
    </section>
  );
}

function deepSeekProvider(provider: LlmProviderSettingsResponse['settings']['providers'][number]) {
  if (provider.adapter !== 'openai' || !URL.canParse(provider.endpoint)) return false;
  const endpoint = new URL(provider.endpoint);
  return (
    endpoint.origin === 'https://api.deepseek.com' &&
    !endpoint.username &&
    !endpoint.password &&
    !endpoint.search &&
    !endpoint.hash &&
    ['', '/', '/v1', '/v1/'].includes(endpoint.pathname)
  );
}

export function WebResearchBindingSettings({
  client,
  configuration,
}: {
  client: AcpClient;
  configuration: LlmProviderSettingsResponse;
}): ReactElement {
  const [binding, setBinding] = useState<
    Awaited<ReturnType<AcpClient['getWebResearchBinding']>> | undefined
  >(undefined);
  const [connectionId, setConnectionId] = useState<string | undefined>(undefined);
  const [rateLimitGroup, setRateLimitGroup] = useState('deepseek');
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [version, setVersion] = useState(0);
  const operation = useRef<{ body: string; id: string } | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setNotice('');
    setBlocked(false);
    operation.current = undefined;
    void client
      .getWebResearchBinding(controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setBinding(value);
        setConnectionId(value?.connectionId);
        setRateLimitGroup(value?.rateLimitGroup ?? 'deepseek');
        setEnabled(value?.enabled ?? false);
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error ? cause.message : 'Could not load the web research binding.',
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [client, version]);

  const providers = configuration.settings.providers.filter(deepSeekProvider);
  const eligible = providers.some(
    (provider) =>
      provider.id === connectionId &&
      provider.enabled &&
      configuration.credentials.some(
        (credential) => credential.providerId === provider.id && credential.configured,
      ),
  );
  async function save(): Promise<void> {
    if (!connectionId || !eligible || !rateLimitGroup.trim() || saving || blocked) return;
    const input = {
      connectionId,
      rateLimitGroup: rateLimitGroup.trim(),
      enabled,
      expectedRevision: binding?.revision ?? 0,
    };
    const body = JSON.stringify(input);
    if (operation.current?.body !== body) operation.current = { body, id: newId() };
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await client.saveWebResearchBinding({
        ...input,
        operationId: operation.current.id,
      });
      setBinding(saved);
      setNotice('DeepSeek web research binding saved.');
    } catch (cause) {
      setBlocked(true);
      setError(
        `${cause instanceof Error ? cause.message : 'Could not confirm the save.'} Reload before trying again.`,
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="DeepSeek web research binding" style={{ marginTop: 24 }}>
      <Typography.Title level={5}>Web research API</Typography.Title>
      <Typography.Paragraph type="secondary">
        Explicitly bind one saved DeepSeek connection for Search/Fetch. This is separate from model
        access and does not change any account preference. Use the same stable rate-limit group for
        duplicate connections and key rotations belonging to one upstream account.
      </Typography.Paragraph>
      {error && (
        <Alert
          type="error"
          showIcon
          message={error}
          action={<Button onClick={() => setVersion((value) => value + 1)}>Reload</Button>}
        />
      )}
      {notice && <Alert type="success" showIcon message={notice} />}
      <Flex vertical gap={12}>
        <Select
          aria-label="DeepSeek web research connection"
          placeholder="Choose a saved DeepSeek connection"
          value={connectionId}
          disabled={loading || saving || blocked}
          onChange={(value) => {
            setConnectionId(value);
            setNotice('');
          }}
          options={providers.map((provider) => {
            const configured = configuration.credentials.some(
              (credential) => credential.providerId === provider.id && credential.configured,
            );
            return {
              value: provider.id,
              label: `${provider.name}${provider.enabled && configured ? '' : ' · unavailable'}`,
              disabled: !provider.enabled || !configured,
            };
          })}
          notFoundContent="Save an enabled DeepSeek connection with a key first."
        />
        <Input
          aria-label="Web research rate-limit group"
          addonBefore="Rate-limit group"
          value={rateLimitGroup}
          maxLength={200}
          disabled={loading || saving || blocked}
          onChange={(event) => setRateLimitGroup(event.target.value)}
        />
        <Flex align="center" gap={8}>
          <Switch
            aria-label="Enable DeepSeek web research"
            checked={enabled}
            disabled={loading || saving || blocked}
            onChange={setEnabled}
          />
          <Typography.Text>Enable Search/Fetch for users who explicitly opt in</Typography.Text>
        </Flex>
        <Typography.Text type="secondary">
          Fixed account limits: 100 searches and 25 fetches per second. Retrieval charges are
          separate from model token charges.
        </Typography.Text>
        <div>
          <Button
            type="primary"
            loading={saving}
            disabled={!connectionId || !eligible || !rateLimitGroup.trim() || loading || blocked}
            onClick={() => void save()}
          >
            Save web research binding
          </Button>
        </div>
      </Flex>
    </section>
  );
}
