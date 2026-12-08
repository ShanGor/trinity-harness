import { responseOutputSchema, type ToolSchema } from '@trinity-harness/contracts';
import { z } from 'zod';

export const responseOutput: ToolSchema = {
  name: 'final_response',
  description:
    'Return the final answer. For a requested report or document, provide a concise summary in text and the complete source in document. Set format to the requested file format, sourceFormat to markdown or html, and content to the document source. Use HTML source for authored layouts and diagrams. The application renders and delivers the document. For ordinary answers supply text without document. Never use text markers to control delivery. This only completes the current response.',
  parameters: z.toJSONSchema(responseOutputSchema, { io: 'input' }),
};
