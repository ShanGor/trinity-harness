import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Empty,
  Flex,
  List,
  Modal,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
} from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import {
  newId,
  type PublicWorkspaceRevision,
  type WorkspaceArtifactListResponse,
} from '@trinity-harness/shared';

function stateLabel(revision: PublicWorkspaceRevision): string {
  if (revision.state === 'local_committed')
    return 'Local only — not recoverable after VM/disk loss';
  if (revision.state === 'failed') return `Commit failed: ${revision.failureCode ?? 'unknown'}`;
  return revision.state;
}

export function WorkspaceRevisions({
  client,
  sessionId,
  guard,
  onRestored,
}: {
  client: AcpClient;
  sessionId: string;
  guard: (action: () => void) => void;
  onRestored: () => void;
}): ReactElement {
  const [data, setData] = useState<Awaited<ReturnType<AcpClient['listWorkspaceRevisions']>>>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void client
      .listWorkspaceRevisions(sessionId, controller.signal)
      .then(setData)
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(String(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [client, sessionId, refresh]);
  const details = async (revision: PublicWorkspaceRevision): Promise<void> => {
    try {
      const result = await client.workspaceRevisionDetails(sessionId, revision.id);
      Modal.info({
        width: 'min(800px, 95vw)',
        title: `Revision ${revision.sequence}`,
        content: (
          <Flex vertical gap={12}>
            <Typography.Text>
              {result.changes.length} changes{result.truncated ? ' (truncated)' : ''}
            </Typography.Text>
            <List
              size="small"
              dataSource={result.changes}
              renderItem={(change) => (
                <List.Item>
                  {change.kind}: {change.path}
                </List.Item>
              )}
            />
            {result.diff.map((diff) => (
              <div key={diff.path}>
                <Typography.Text strong>{diff.path}</Typography.Text>
                <pre style={{ maxHeight: 320, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
                  {diff.text ?? diff.status}
                </pre>
              </div>
            ))}
          </Flex>
        ),
      });
    } catch (failure) {
      setError(String(failure));
    }
  };
  const restore = (revision: PublicWorkspaceRevision): void =>
    guard(() => {
      Modal.confirm({
        title: `Restore revision ${revision.sequence}?`,
        content:
          'The current workspace is committed as a durable safety revision first. Restore can be undone.',
        onOk: async () => {
          try {
            await client.restoreWorkspaceRevision(sessionId, revision.id, newId());
            onRestored();
            setRefresh((value) => value + 1);
          } catch (failure) {
            setError(String(failure));
          }
        },
      });
    });
  const latestListedRevision = data?.revisions.reduce<PublicWorkspaceRevision | undefined>(
    (latest, revision) => (!latest || revision.sequence > latest.sequence ? revision : latest),
    undefined,
  );
  const hasListedDurableRevision = !!data?.revisions.some(
    (revision) => revision.state === 'durable',
  );
  const remoteRecovery = !!data?.status.remoteRecoveryAvailable && hasListedDurableRevision;
  const durabilityMessage = !data
    ? ''
    : remoteRecovery
      ? 'A listed durable snapshot uses shared object storage; replacement-VM recovery is available.'
      : data.status.topology === 'shared'
        ? hasListedDurableRevision
          ? 'Shared storage is configured, but current status does not confirm replacement-VM recovery.'
          : 'No durable shared snapshot is listed; replacement-VM recovery is not available.'
        : hasListedDurableRevision
          ? 'Durable snapshots use single-node storage; cross-host recovery is not available.'
          : 'No durable snapshot is listed. Single-node storage cannot recover from VM/disk loss.';
  return (
    <Flex vertical gap={12}>
      {data && (
        <Alert
          type={latestListedRevision?.state === 'failed' ? 'error' : 'info'}
          message={
            latestListedRevision?.state === 'failed'
              ? `Latest revision commit failed (${latestListedRevision.failureCode ?? 'unknown'}). ${durabilityMessage}`
              : durabilityMessage
          }
          description={`Latest listed state: ${latestListedRevision ? stateLabel(latestListedRevision) : 'no revisions'}. Keep ${data.status.revisionLimit} revisions. Scratch is ${data.status.scratchConfigured ? 'ephemeral per session and excluded' : 'not configured'}.`}
          showIcon
        />
      )}
      <Button onClick={() => setRefresh((value) => value + 1)}>Refresh revisions</Button>
      {loading && <Spin />}
      {error && <Alert type="error" message={error} showIcon />}
      {data && !data.revisions.length && !loading && <Empty description="No workspace revisions" />}
      <List
        dataSource={data?.revisions ?? []}
        renderItem={(revision) => (
          <List.Item
            actions={
              revision.state === 'failed'
                ? []
                : [
                    <Button key="show" onClick={() => void details(revision)}>
                      Changes
                    </Button>,
                    <Button key="restore" onClick={() => restore(revision)}>
                      Restore
                    </Button>,
                  ]
            }
          >
            <List.Item.Meta
              title={
                <Space>
                  #{revision.sequence}
                  <Tag>{revision.source.kind}</Tag>
                  <Tag
                    color={
                      revision.state === 'durable'
                        ? 'green'
                        : revision.state === 'failed'
                          ? 'red'
                          : 'orange'
                    }
                  >
                    {stateLabel(revision)}
                  </Tag>
                </Space>
              }
              description={`${new Date(revision.createdAt).toLocaleString()} · +${revision.summary.added} ~${revision.summary.modified} −${revision.summary.deleted} · ${revision.summary.files} files`}
            />
          </List.Item>
        )}
      />
    </Flex>
  );
}

export function ArtifactHistory({
  client,
  sessionId,
  guard,
  selectedArtifactId,
  selectionNonce,
  onRestored,
}: {
  client: AcpClient;
  sessionId: string;
  guard: (action: () => void) => void;
  selectedArtifactId?: string;
  selectionNonce?: number;
  onRestored: () => void;
}): ReactElement {
  const [deleted, setDeleted] = useState(false);
  const [data, setData] = useState<WorkspaceArtifactListResponse>();
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const openedSelection = useRef('');
  const load = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void client
      .listWorkspaceArtifacts(sessionId, deleted, controller.signal)
      .then(setData)
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(String(failure));
      });
    return () => controller.abort();
  }, [client, sessionId, deleted, refresh]);
  const preview = useCallback(
    async (artifactId: string): Promise<void> => {
      try {
        const { revision, base64 } = await client.workspaceArtifactContent(sessionId, artifactId);
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        const blob = new Blob([bytes], { type: revision.mimeType });
        const url = URL.createObjectURL(blob);
        if (revision.mimeType.startsWith('text/') || revision.mimeType === 'application/json') {
          Modal.info({
            title: `${revision.sourcePath} · v${revision.version}`,
            width: 'min(800px, 95vw)',
            content: (
              <pre style={{ maxHeight: 500, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
                {new TextDecoder().decode(bytes)}
              </pre>
            ),
          });
        }
        const link = document.createElement('a');
        link.href = url;
        link.download = revision.sourcePath.split('/').at(-1) ?? 'artifact';
        document.body.append(link);
        try {
          link.click();
        } finally {
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      } catch (failure) {
        setError(String(failure));
      }
    },
    [client, sessionId],
  );
  useEffect(() => {
    if (!selectedArtifactId || !data) return;
    const selected = document.getElementById(`workspace-artifact-${selectedArtifactId}`);
    if (!selected) return;
    selected.scrollIntoView?.({ block: 'nearest' });
    selected.focus({ preventScroll: true });
  }, [data, selectedArtifactId]);
  useEffect(() => {
    if (!selectedArtifactId) {
      openedSelection.current = '';
      return;
    }
    const key = `${sessionId}:${selectionNonce ?? 0}:${selectedArtifactId}`;
    if (openedSelection.current === key) return;
    openedSelection.current = key;
    void preview(selectedArtifactId);
  }, [preview, selectedArtifactId, selectionNonce, sessionId]);
  const action = async (
    artifactId: string,
    operation: 'delete' | 'undelete' | 'restore',
  ): Promise<void> => {
    try {
      await client.workspaceArtifactAction(sessionId, artifactId, operation, newId());
      if (operation === 'restore') onRestored();
      load();
    } catch (failure) {
      setError(String(failure));
    }
  };
  const lineageAction = async (
    lineageId: string,
    operation: 'delete' | 'undelete',
  ): Promise<void> => {
    try {
      await client.workspaceLineageAction(sessionId, lineageId, operation, newId());
      load();
    } catch (failure) {
      setError(String(failure));
    }
  };
  return (
    <Flex vertical gap={12}>
      <Flex justify="space-between" align="center">
        <Typography.Text>Recently deleted</Typography.Text>
        <Switch
          checked={deleted}
          onChange={setDeleted}
          aria-label="Show recently deleted artifacts"
        />
      </Flex>
      {error && <Alert type="error" message={error} showIcon />}
      {data?.truncated && (
        <Alert
          type="info"
          message="Showing a bounded artifact page. Some lineages or versions are not listed; direct links still open their exact immutable revision."
          showIcon
        />
      )}
      <List
        dataSource={data?.lineages ?? []}
        locale={{ emptyText: <Empty description="No published artifact versions" /> }}
        renderItem={(lineage) => {
          const revisions =
            data?.revisions.filter((revision) => revision.lineageId === lineage.id) ?? [];
          return (
            <List.Item>
              <Flex vertical gap={8} style={{ width: '100%' }}>
                <Flex justify="space-between" gap={8}>
                  <Typography.Text strong>{lineage.path}</Typography.Text>
                  <Button
                    size="small"
                    onClick={() =>
                      void lineageAction(lineage.id, lineage.deletedAt ? 'undelete' : 'delete')
                    }
                  >
                    {lineage.deletedAt ? 'Undelete lineage' : 'Delete lineage'}
                  </Button>
                </Flex>
                <List
                  size="small"
                  dataSource={revisions}
                  renderItem={(revision) => (
                    <List.Item
                      id={`workspace-artifact-${revision.id}`}
                      data-artifact-id={revision.id}
                      aria-current={selectedArtifactId === revision.id ? 'true' : undefined}
                      tabIndex={selectedArtifactId === revision.id ? -1 : undefined}
                      style={
                        selectedArtifactId === revision.id
                          ? { backgroundColor: '#e6f4ff', outline: '1px solid #91caff' }
                          : undefined
                      }
                      actions={[
                        <Button
                          key="preview"
                          size="small"
                          disabled={!!revision.purgedAt}
                          onClick={() => void preview(revision.id)}
                        >
                          Preview / download
                        </Button>,
                        <Button
                          key="restore"
                          size="small"
                          disabled={!!revision.purgedAt}
                          onClick={() => guard(() => void action(revision.id, 'restore'))}
                        >
                          Restore
                        </Button>,
                        <Button
                          key="delete"
                          size="small"
                          disabled={!!revision.purgedAt}
                          onClick={() =>
                            void action(
                              revision.id,
                              revision.deletedAt || lineage.deletedAt ? 'undelete' : 'delete',
                            )
                          }
                        >
                          {revision.deletedAt || lineage.deletedAt ? 'Undelete' : 'Delete'}
                        </Button>,
                      ]}
                    >
                      <List.Item.Meta
                        title={`v${revision.version} · ${revision.mimeType} · ${revision.size} bytes`}
                        description={`${new Date(revision.createdAt).toLocaleString()} · ${revision.hash}${revision.purgeAfter ? ` · retained until ${new Date(revision.purgeAfter).toLocaleString()}` : ''}${revision.purgedAt ? ' · deleted by user' : ''}`}
                      />
                    </List.Item>
                  )}
                />
              </Flex>
            </List.Item>
          );
        }}
      />
    </Flex>
  );
}
