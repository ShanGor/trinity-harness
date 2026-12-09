import { responseOutputSchema, type ToolSchema } from '@trinity-harness/contracts';
import { z } from 'zod';

export const responseOutput: ToolSchema = {
  name: 'final_response',
  description:
    'Return the final answer in text. For requested files, save them in the session workspace using authorized tools before this call. List the completed deliverables as workspace-relative paths in artifacts. For an existing-file or redelivery request, read and select the existing file without rewriting it. Use [] for source-only reads. Use outcome for partial work or a clarification requiring the user. Use the requested file formats. If a requested deliverable is blocked by a registered denied tool, explain the incomplete work in text and list that tool in requiredTools; omit uncreated files. Call this function to finish every answer, including ordinary text replies.',
  parameters: z.toJSONSchema(responseOutputSchema, { io: 'input' }),
};

export const responseOutputWithArtifacts: ToolSchema = {
  ...responseOutput,
  parameters: z.toJSONSchema(responseOutputSchema.required({ artifacts: true }), { io: 'input' }),
};
