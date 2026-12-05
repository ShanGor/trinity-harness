import type { configurableToolSchema } from '@trinity-harness/shared';

export const toolLabels: Record<(typeof configurableToolSchema.options)[number], string> = {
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
  send_message: 'Send private channel messages',
};
