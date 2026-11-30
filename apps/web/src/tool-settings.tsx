import { useEffect, useState, type ReactElement } from 'react';
import { Alert, Button, Flex, Modal, Switch, Typography } from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import {
  configurableToolSchema,
  parsePermissionPolicy,
  type ToolPreferences,
  type WebResearchProviderPreference,
} from '@trinity-harness/shared';
import { WebResearchPreferenceOptions } from './web-research-settings';

const labels: Record<(typeof configurableToolSchema.options)[number], string> = {
  browser: 'Browser',
  research: 'Research notes',
  calendar: 'Calendar',
  persona: 'Update personal profile',
  recall: 'Recall conversations and memory',
  memory_propose: 'Propose archival memories',
  memory_merge: 'Merge archival memories',
  read_file: 'Read workspace files',
  read_blob: 'Read attachments',
  glob: 'Find files',
  write_file: 'Write files',
  edit_file: 'Edit files',
  bash: 'Run commands',
  skill: 'Load skills',
  subagent: 'Delegate tasks',
  lsp_hover: 'Code information',
  lsp_symbols: 'Code symbols',
  lsp_diagnostics: 'Code diagnostics',
  lsp_rename: 'Rename code symbols',
};

export function ToolSettingsModal({
  client,
  sessionId,
  onClose,
}: {
  client: AcpClient;
  sessionId?: string;
  onClose(): void;
}): ReactElement {
  const [preferences, setPreferences] = useState<ToolPreferences>({ disabledTools: [] });
  const [account, setAccount] = useState<ToolPreferences>({ disabledTools: [] });
  const [research, setResearch] = useState<
    Awaited<ReturnType<AcpClient['getWebResearchPreference']>> | undefined
  >(undefined);
  const [researchPreference, setResearchPreference] =
    useState<WebResearchProviderPreference>('browser');
  const [policy, setPolicy] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [editable, setEditable] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setLoaded(false);
    setError('');
    void Promise.all([
      client.getToolPreferences(abort.signal),
      sessionId ? client.getSessionSettings(sessionId, abort.signal) : Promise.resolve(null),
      sessionId ? Promise.resolve(null) : client.getWebResearchPreference(abort.signal),
    ])
      .then(([owner, session, webResearch]) => {
        if (abort.signal.aborted) return;
        setAccount(owner);
        if (webResearch) {
          setResearch(webResearch);
          setResearchPreference(webResearch.preference);
        }
        setEditable(session?.canChangePolicy ?? true);
        setPolicy(session?.policy ?? '');
        const restrictions = session ? parsePermissionPolicy(session.policy) : null;
        setPreferences(
          session
            ? {
                disabledTools: configurableToolSchema.options.filter(
                  (name) => (restrictions?.tools[name] ?? restrictions?.tools['*']) === 'denied',
                ),
              }
            : owner,
        );
        setLoaded(true);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Could not load tool settings. Reload to try again.');
      });
    return () => abort.abort();
  }, [client, sessionId, reload]);

  async function save(): Promise<void> {
    setSaving(true);
    setError('');
    try {
      if (sessionId) {
        const next = parsePermissionPolicy(policy);
        for (const name of configurableToolSchema.options) {
          if (preferences.disabledTools.includes(name)) next.tools[name] = 'denied';
          else if ((next.tools[name] ?? next.tools['*']) === 'denied') {
            // Under a wildcard denial, explicitly enabling one tool restores
            // ordinary approval checks rather than inheriting that denial.
            if (next.tools['*'] === 'denied') next.tools[name] = 'ask';
            else delete next.tools[name];
          }
        }
        await client.setSessionPolicy(sessionId, JSON.stringify(next));
      } else {
        await client.setToolPreferences(preferences);
        if (research && researchPreference !== research.preference)
          await client.setWebResearchPreference(researchPreference);
      }
      onClose();
    } catch {
      setLoaded(false);
      setError('Could not confirm the save. Reload to check the saved settings.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      open
      title={sessionId ? 'Conversation tools' : 'Tool settings'}
      onCancel={saving ? undefined : onClose}
      styles={{ body: { maxHeight: '65dvh', overflowY: 'auto' } }}
      footer={
        <Flex justify="flex-end" gap={8}>
          <Button disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="primary"
            loading={saving}
            disabled={!loaded || !editable}
            onClick={() => void save()}
          >
            Save tools
          </Button>
        </Flex>
      }
    >
      <Typography.Paragraph>
        {sessionId
          ? 'Restrict tools for this conversation. Account restrictions also apply.'
          : 'Choose which tools the assistant can use across your conversations. Conversation permissions and approvals also apply.'}
      </Typography.Paragraph>
      <Typography.Paragraph type="secondary">
        Calendar access controls assistant calls. Manage existing reminders and scheduled tasks
        separately in Calendar and Scheduled. Personal profile reading continues through background
        memory. Automatic profile updates have a separate setting in Memory. Changes take effect
        before subsequent model requests and tool actions.
      </Typography.Paragraph>
      {!sessionId && research && (
        <section aria-label="Account web research settings" style={{ marginBottom: 24 }}>
          <Typography.Title level={5}>Web research</Typography.Title>
          <WebResearchPreferenceOptions
            value={researchPreference}
            disabled={!loaded || saving || !editable}
            apiAvailable={research.apiAvailable}
            onChange={(value) => {
              if (value !== 'inherit') setResearchPreference(value);
            }}
          />
          {!research.apiAvailable && research.unavailableReason && (
            <Alert type="info" showIcon message={research.unavailableReason} />
          )}
        </section>
      )}
      {error && (
        <Alert
          type="error"
          message={error}
          action={<Button onClick={() => setReload((n) => n + 1)}>Reload</Button>}
        />
      )}
      {configurableToolSchema.options.map((name) => {
        const accountDenied = !!sessionId && account.disabledTools.includes(name);
        return (
          <Flex
            key={name}
            justify="space-between"
            align="center"
            style={{ minHeight: 44, gap: 16 }}
          >
            <label
              htmlFor={`tool-${name}`}
              style={{ display: 'flex', alignItems: 'center', minHeight: 44, flex: 1 }}
            >
              {labels[name]}
              {accountDenied ? ' · disabled in account' : ''}
            </label>
            <Switch
              id={`tool-${name}`}
              aria-label={labels[name]}
              checked={!accountDenied && !preferences.disabledTools.includes(name)}
              disabled={!loaded || saving || !editable || accountDenied}
              onChange={(enabled) =>
                setPreferences((current) => ({
                  disabledTools: enabled
                    ? current.disabledTools.filter((entry) => entry !== name)
                    : [...current.disabledTools, name],
                }))
              }
            />
          </Flex>
        );
      })}
    </Modal>
  );
}
