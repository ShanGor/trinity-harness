import { useEffect, useState, type ReactElement } from 'react';
import { Alert, App, Button, Flex, Input, List, Modal, Typography } from 'antd';
import type { AcpClient } from '@trinity-harness/client-acp';
import type { MemorySnapshot, CompanionMemoryChange } from '@trinity-harness/shared';
import { newId } from '@trinity-harness/shared';

export function CompanionMemory({ client }: { client: AcpClient }): ReactElement {
  const { message } = App.useApp();
  const [snapshot, setSnapshot] = useState<MemorySnapshot>();
  const [error, setError] = useState('');
  const [fact, setFact] = useState('');
  const [persona, setPersona] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void client
      .getCompanionMemory()
      .then((value) => {
        if (active) {
          setSnapshot(value);
          setPersona(value.persona?.content ?? '');
        }
      })
      .catch((error: unknown) => {
        if (active) setError(String(error));
      });
    return () => {
      active = false;
    };
  }, [client]);
  const change = async (
    command: Pick<CompanionMemoryChange, 'operation' | 'memoryId' | 'text'>,
  ): Promise<boolean> => {
    if (!snapshot) return false;
    setSaving(true);
    try {
      const value = await client.changeCompanionMemory({
        ...command,
        operationId: newId(),
        expectedRevision: snapshot.revision,
      });
      setSnapshot(value);
      if (command.operation === 'clear') setPersona(value.persona?.content ?? '');
      return true;
    } catch (error) {
      void message.error(String(error));
      return false;
    } finally {
      setSaving(false);
    }
  };
  return (
    <Flex vertical gap={16} className="assistant-page">
      <Typography.Title level={2}>Companion memory</Typography.Title>
      <Typography.Paragraph>
        This space remembers companion conversations independently of professional memory.
        Forgetting stops historical recall immediately; original chat logs remain retained.
      </Typography.Paragraph>
      {error && <Alert type="error" message={error} />}
      <Input.TextArea
        aria-label="Companion persona"
        value={persona}
        maxLength={16000}
        onChange={(event) => setPersona(event.target.value)}
        placeholder="Companion preferences and personal facts"
      />
      <Button
        disabled={!snapshot || saving || persona === snapshot.persona?.content}
        onClick={async () => {
          if (!snapshot) return;
          setSaving(true);
          try {
            await client.saveCompanionPersona(persona, snapshot.persona?.revision ?? 0);
            setSnapshot(await client.getCompanionMemory());
          } catch (error) {
            void message.error(String(error));
          } finally {
            setSaving(false);
          }
        }}
      >
        Save companion persona
      </Button>
      <Flex gap={8}>
        <Input
          aria-label="Remember companion fact"
          value={fact}
          maxLength={2000}
          onChange={(event) => setFact(event.target.value)}
        />
        <Button
          disabled={!snapshot || saving || !fact.trim()}
          onClick={async () => {
            if (await change({ operation: 'remember', text: fact.trim() })) setFact('');
          }}
        >
          Remember
        </Button>
      </Flex>
      <List
        dataSource={snapshot?.items ?? []}
        renderItem={(item) => (
          <List.Item
            actions={[
              <Button
                key="forget"
                disabled={saving}
                onClick={() => void change({ operation: 'forget', memoryId: item.memoryId })}
              >
                Forget
              </Button>,
            ]}
          >
            {item.value}
          </List.Item>
        )}
      />
      <Button
        danger
        disabled={!snapshot || saving}
        onClick={() =>
          Modal.confirm({
            title: 'Clear companion memories and stop recalling earlier companion conversations?',
            content: 'Professional memory stays separate. Original chat logs are retained.',
            onOk: async () => {
              if (!(await change({ operation: 'clear' })))
                throw new Error('Companion memory was not cleared');
            },
          })
        }
      >
        Clear companion memory
      </Button>
    </Flex>
  );
}
