import { responseOutputSchema, type ToolSchema } from '@trinity-harness/contracts';
import { z } from 'zod';

export const responseOutput: ToolSchema = {
  name: 'final_response',
  description:
    'Return the final answer. For a requested report or document, provide a concise summary in text and the complete Markdown source in document, selecting the requested output format. The application renders and delivers the document. Ordinary answers can use normal text output. This only completes the current response.',
  parameters: z.toJSONSchema(responseOutputSchema, { io: 'input' }),
};
