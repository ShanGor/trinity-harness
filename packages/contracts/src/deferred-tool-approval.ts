import { z } from 'zod';
import { permissionPolicySchema } from './approval.js';

export const deferredToolTicketSchema = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  tenantId: z.uuid(),
  actor: z.uuid(),
  promptId: z.uuid(),
  promptSeq: z.number().int().positive(),
  cancellationSeq: z.number().int().positive(),
  callSeq: z.number().int().positive(),
  callId: z.string().min(1).max(256),
  toolName: z.string().min(1).max(100),
  policy: permissionPolicySchema,
  effectivePolicy: permissionPolicySchema,
  evidence: z.string().regex(/^[a-f0-9]{64}$/),
  argsPreview: z.string().max(1999),
  at: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type DeferredToolTicket = z.infer<typeof deferredToolTicketSchema>;
export type DeferredToolState = 'pending' | 'allowed' | 'rejected' | 'dispatching';

export interface DeferredToolApprovalPort {
  suspend(ticket: DeferredToolTicket): Promise<boolean>;
  current(
    sessionId: string,
    promptId: string,
  ): Promise<{ ticket: DeferredToolTicket; state: DeferredToolState } | null>;
  claim(id: string, at: Date): Promise<boolean>;
  finish(id: string): Promise<void>;
}

export interface DeferredToolDecisionPort {
  decide(
    scope: { sessionId: string; tenantId: string; userId: string },
    id: string,
    outcome: 'allowed' | 'rejected',
    at: Date,
  ): Promise<boolean>;
}
