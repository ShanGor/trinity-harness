import { CalendarUpdates } from './personal-calendar';
import { readHistoryTimezone } from './history-timezone';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Select,
  Typography,
} from 'antd';
import type { AcpClient, SessionSummary } from '@trinity-harness/client-acp';
import {
  newId,
  nextScheduleInstant,
  type ScheduleRecord,
  type InboxItem,
} from '@trinity-harness/shared';

export function ScheduledTasks({
  client,
  sessions,
  onOpen,
  onOpenCalendar,
}: {
  client: AcpClient;
  sessions: SessionSummary[];
  onOpen: (id: string) => void;
  onOpenCalendar?: () => void;
}): ReactElement {
  const [available, setAvailable] = useState(false);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [consolidation, setConsolidation] = useState<'review' | 'memory' | undefined>();
  const [saving, setSaving] = useState(false);
  const [replacement, setReplacement] = useState<ScheduleRecord | null>(null);
  const operation = useRef(newId());
  const [form] = Form.useForm<{
    title: string;
    request: string;
    sourceSessionId: string;
    hour: number;
    minute: number;
    timezone: string;
    mergeAcceptedFacts?: boolean;
    followUp?: boolean;
    followUpAt?: string;
  }>();
  const followUp = !!Form.useWatch('followUp', form) && !consolidation && !replacement;
  const hour = Form.useWatch('hour', form),
    minute = Form.useWatch('minute', form),
    timezone = Form.useWatch('timezone', form);
  const nextRun = useMemo(() => {
    if (typeof hour !== 'number' || typeof minute !== 'number' || !timezone) return null;
    try {
      return nextScheduleInstant(
        {
          title: 'Preview',
          request: 'Preview',
          sourceSessionId: '00000000-0000-7000-8000-000000000001',
          timezone,
          timing: {
            kind: 'daily',
            hour,
            minute,
            weekdays:
              replacement?.timing.kind === 'daily'
                ? replacement.timing.weekdays
                : [0, 1, 2, 3, 4, 5, 6],
          },
        },
        new Date(),
      );
    } catch {
      return null;
    }
  }, [hour, minute, timezone, replacement]);
  const load = useCallback(async (): Promise<void> => {
    try {
      const [result, notices] = await Promise.all([client.getSchedules(), client.getInbox()]);
      setAvailable(result.available);
      setSchedules(result.schedules);
      setInbox(notices.items);
      setError('');
    } catch {
      setError('Could not load scheduled tasks. Try refreshing.');
    }
  }, [client]);
  useEffect(() => {
    void load();
  }, [load]);
  const acknowledge = async (id: string): Promise<void> => {
    try {
      await client.acknowledgeNotification(id);
      await load();
    } catch {
      setError('Could not mark this update as read. Refresh and try again.');
    }
  };
  const change = async (schedule: ScheduleRecord): Promise<void> => {
    try {
      await client.setScheduleEnabled(schedule, !schedule.enabled);
      await load();
    } catch {
      setError(
        'Could not change this schedule. Refresh and try again. If its source Work session was closed or access changed, set up a replacement with an active personal Work workspace.',
      );
    }
  };
  return (
    <section className="scheduled-page" aria-labelledby="scheduled-title">
      <CalendarUpdates client={client} />
      {available && inbox.some((item) => item.scheduleId === null) && (
        <>
          <Typography.Title level={2}>Work updates</Typography.Title>
          <List
            dataSource={inbox.filter((item) => item.scheduleId === null)}
            renderItem={(item) => {
              const status = item.status;
              return (
                <List.Item
                  actions={[
                    <Button
                      key="open"
                      onClick={() => {
                        void acknowledge(item.id);
                        if (item.sessionId) onOpen(item.sessionId);
                      }}
                    >
                      {status === 'needs_input'
                        ? 'Answer in task'
                        : status === 'needs_approval'
                          ? 'Review approval'
                          : 'Open task'}
                    </Button>,
                  ]}
                >
                  <List.Item.Meta title={item.title} description={status.replaceAll('_', ' ')} />
                </List.Item>
              );
            }}
          />
        </>
      )}
      <Typography.Title id="scheduled-title" level={2}>
        Scheduled tasks
      </Typography.Title>
      {error && <Alert type="error" message={error} />}
      {!available ? (
        <Typography.Paragraph>
          Scheduling isn’t available yet in this deployment.
        </Typography.Paragraph>
      ) : (
        <>
          <Typography.Paragraph>
            Daily delegations run in the selected personal workspace, even when you close this page.
            Ordinary missed and overlapping runs are skipped. Nightly reviews catch up the previous
            seven local days, one at a time. Actions still require the task’s normal permissions and
            approvals.
          </Typography.Paragraph>
          <Button
            type="primary"
            onClick={() => {
              operation.current = newId();
              setReplacement(null);
              setConsolidation(undefined);
              setCreating(true);
            }}
          >
            New schedule
          </Button>
          <Button
            onClick={() => {
              operation.current = newId();
              setReplacement(null);
              setConsolidation('review');
              form.setFieldsValue({
                title: 'Nightly digest and memory review',
                request:
                  'Review my previous day of personal conversations and prepare a source-linked digest and memory proposals.',
                hour: 3,
                minute: 0,
              });
              setCreating(true);
            }}
          >
            Nightly memory review
          </Button>
          <Button
            onClick={() => {
              operation.current = newId();
              setReplacement(null);
              setConsolidation('memory');
              form.setFieldsValue({
                title: 'Nightly memory consolidation',
                mergeAcceptedFacts: false,
                request:
                  'Review my personal conversations, group recurring topics and save missing stable personal facts with original user sources.',
                hour: 3,
                minute: 0,
              });
              setCreating(true);
            }}
          >
            Nightly memory consolidation
          </Button>
          <Button onClick={() => void load()}>Refresh</Button>
          {!schedules.some((schedule) => schedule.enabled && schedule.consolidation) && (
            <Alert
              type="info"
              message="Nightly memory processing is not enabled. Enable a nightly review or consolidation schedule to start it."
            />
          )}
          <List
            dataSource={schedules}
            locale={{ emptyText: 'No scheduled tasks' }}
            renderItem={(schedule) => (
              <List.Item
                actions={[
                  <Button
                    key="toggle"
                    onClick={() =>
                      schedule.calendarItemId ? onOpenCalendar?.() : void change(schedule)
                    }
                  >
                    {schedule.calendarItemId
                      ? 'Manage in Calendar'
                      : schedule.enabled
                        ? 'Pause'
                        : 'Resume'}
                  </Button>,
                  ...(!schedule.enabled &&
                  !schedule.calendarItemId &&
                  schedule.timing.kind === 'daily'
                    ? [
                        <Button
                          key="replace"
                          onClick={() => {
                            operation.current = newId();
                            setReplacement(schedule);
                            setConsolidation(schedule.consolidation);
                            form.setFieldsValue({
                              title: schedule.title,
                              request: schedule.request,
                              sourceSessionId: undefined,
                              hour: schedule.timing.kind === 'daily' ? schedule.timing.hour : 3,
                              minute: schedule.timing.kind === 'daily' ? schedule.timing.minute : 0,
                              timezone: schedule.timezone,
                              mergeAcceptedFacts: schedule.mergeAcceptedFacts ?? false,
                            });
                            setCreating(true);
                          }}
                        >
                          Set up replacement
                        </Button>,
                      ]
                    : []),
                ]}
              >
                <List.Item.Meta
                  title={schedule.title}
                  description={
                    <>
                      <p>{schedule.request}</p>
                      <span>
                        {schedule.enabled ? 'Enabled' : 'Paused'} · {schedule.timezone} · Next:{' '}
                        {schedule.nextFireAt
                          ? new Date(schedule.nextFireAt).toLocaleString(undefined, {
                              timeZone: schedule.timezone,
                            })
                          : 'none'}
                      </span>
                      {!schedule.enabled &&
                        inbox.find((item) => item.scheduleId === schedule.id)?.reason ===
                          'access_revoked' && (
                          <Alert
                            type="warning"
                            message="Stopped because the source Work session was closed or access changed. Set up a replacement with an active personal Work workspace to restart future runs."
                          />
                        )}
                    </>
                  }
                />
              </List.Item>
            )}
          />
          <Typography.Title level={3}>Run history</Typography.Title>
          <Typography.Paragraph type="secondary">
            Each entry is one execution. Pause and Resume above control future runs. Scheduled runs
            stay here when opened and do not appear in Recent sessions.
          </Typography.Paragraph>
          <List
            dataSource={inbox.filter((item) => item.scheduleId !== null)}
            locale={{
              emptyText:
                'No scheduled runs recorded yet. Completed digests and memory results will appear here.',
            }}
            renderItem={(item) => {
              const taskState = sessions.find(
                (session) => session.sessionId === item.sessionId,
              )?.taskState;
              const displayStatus =
                item.status === 'needs_input'
                  ? 'Waiting for your answer'
                  : item.status === 'partial'
                    ? 'Partial result'
                    : item.status;
              return (
                <List.Item
                  actions={[
                    ...(item.sessionId
                      ? [
                          <Button
                            key="open"
                            onClick={() => {
                              void acknowledge(item.id);
                              onOpen(item.sessionId!);
                            }}
                          >
                            {item.status === 'needs_input' && taskState === 'needs_input'
                              ? 'Answer in task'
                              : 'View run'}
                          </Button>,
                        ]
                      : []),
                    ...(!item.readAt
                      ? [
                          <Button key="read" onClick={() => void acknowledge(item.id)}>
                            Mark read
                          </Button>,
                        ]
                      : []),
                  ]}
                >
                  <List.Item.Meta
                    title={`${item.readAt ? '' : '● '}${item.title}`}
                    description={`${displayStatus} · ${item.reason === 'expired' ? 'Older catch-up dates expired (seven-day limit)' : item.reason === 'access_revoked' ? 'Source Work session closed or access changed; schedule stopped' : (item.reason ?? '')} · ${new Date(item.at).toLocaleString()}${item.attempts ? ` · Attempt ${item.attempts}` : ''}${item.retryAt ? ` · Retry after ${new Date(item.retryAt).toLocaleString()}` : ''}`}
                  />
                </List.Item>
              );
            }}
          />
        </>
      )}
      <Modal
        title={
          consolidation === 'memory'
            ? 'Enable nightly memory consolidation'
            : consolidation
              ? 'Enable nightly memory review'
              : 'Create schedule'
        }
        open={creating}
        confirmLoading={saving}
        onCancel={() => setCreating(false)}
        onOk={() => form.submit()}
        okText="Enable schedule"
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            hour: 9,
            minute: 0,
            timezone: readHistoryTimezone(),
          }}
          onFinish={async (values) => {
            setSaving(true);
            try {
              await client.createSchedule({
                ...(consolidation ? { consolidation } : {}),
                ...(consolidation === 'memory' && values.mergeAcceptedFacts
                  ? { mergeAcceptedFacts: true }
                  : {}),
                title: values.title,
                request: values.request,
                sourceSessionId: values.sourceSessionId,
                timezone: values.timezone,
                operationId: operation.current,
                ...(followUp ? { continueWork: true as const } : {}),
                timing:
                  followUp && values.followUpAt
                    ? { kind: 'once', at: new Date(values.followUpAt).toISOString() }
                    : {
                        kind: 'daily',
                        hour: values.hour,
                        minute: values.minute,
                        weekdays:
                          replacement?.timing.kind === 'daily'
                            ? replacement.timing.weekdays
                            : [0, 1, 2, 3, 4, 5, 6],
                      },
              });
              setCreating(false);
              form.resetFields();
              await load();
            } catch {
              setError(
                'Could not create this schedule. Check its timezone and personal Work source.',
              );
            } finally {
              setSaving(false);
            }
          }}
        >
          {replacement && (
            <Alert
              type="info"
              message="Choose an active personal Work workspace for this replacement. The original schedule stays paused and its run history is preserved. The replacement starts with the next scheduled time; paused dates are not rerun."
            />
          )}
          {consolidation && (
            <Alert
              type="info"
              message={
                consolidation === 'memory'
                  ? 'Groups the previous day by topic and automatically appends missing stable personal facts to Persona from expanded original user messages. Requires automatic memory to be enabled. Direct English/Chinese personal declarations are saved verbatim; unsupported wording and contradictions remain proposals. Existing Persona content is preserved. The separate option below permits merging equivalent accepted archival facts while retaining history. Saved revisions and sources appear in Memory, and the digest appears in Updates. Missed dates catch up within seven days; runs that attempted writes are never automatically retried.'
                  : 'Reviews the previous local calendar day and delivers a digest with topic groups and source-linked memory proposals in Updates. Review proposals in Memory settings before saving. Missed reviews catch up the previous seven local days, oldest first. Failed recall-only reviews get up to three attempts with backoff; cancelled reviews are not retried. No automatic Persona changes.'
              }
            />
          )}
          {consolidation === 'memory' && (
            <Form.Item name="mergeAcceptedFacts" valuePropName="checked">
              <Checkbox>
                Allow merging equivalent accepted archival facts; retain all original sources and
                history
              </Checkbox>
            </Form.Item>
          )}
          <Form.Item name="title" label="Name" rules={[{ required: true, max: 200 }]}>
            <Input />
          </Form.Item>
          <Form.Item
            name="request"
            label="What should your assistant do?"
            rules={[{ required: true, max: 20_000 }]}
          >
            <Input.TextArea rows={4} />
          </Form.Item>
          <Form.Item
            name="sourceSessionId"
            label="Personal Work workspace and permissions"
            rules={[{ required: true }]}
          >
            <Select
              options={sessions
                .filter(
                  (s) =>
                    s.profile !== 'companion' &&
                    s.sessionRole !== 'main' &&
                    s.scope === 'personal' &&
                    !s.scheduledRun,
                )
                .map((s) => ({ value: s.sessionId, label: s.title }))}
            />
          </Form.Item>
          {!consolidation && !replacement && (
            <Form.Item name="followUp" valuePropName="checked">
              <Checkbox>Continue the selected Work once</Checkbox>
            </Form.Item>
          )}
          {followUp ? (
            <Form.Item
              name="followUpAt"
              label="Run once (device local time)"
              rules={[{ required: true }]}
            >
              <Input type="datetime-local" />
            </Form.Item>
          ) : (
            <>
              <Form.Item name="hour" label="Hour (0–23)" rules={[{ required: true }]}>
                <InputNumber min={0} max={23} />
              </Form.Item>
              <Form.Item name="minute" label="Minute" rules={[{ required: true }]}>
                <InputNumber min={0} max={59} />
              </Form.Item>
            </>
          )}
          <Form.Item name="timezone" label="Timezone" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          {!followUp && nextRun && (
            <Typography.Paragraph>
              Next run: {nextRun.toLocaleString(undefined, { timeZone: timezone })} ({timezone})
            </Typography.Paragraph>
          )}
          <Typography.Paragraph type="secondary">
            {followUp
              ? 'The request resumes this Work at the chosen time if its conversation and permissions are unchanged.'
              : 'The request runs daily in a separate task. Pausing prevents future runs. Use Stop inside the task to cancel an active run.'}
          </Typography.Paragraph>
        </Form>
      </Modal>
    </section>
  );
}
