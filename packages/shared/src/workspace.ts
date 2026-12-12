import { z } from 'zod';

/** Workspace choice sent when creating a session. */
export const workspaceSelectionSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('personal'), path: z.string().max(500).optional() }).strict(),
  z.object({ scope: z.literal('team'), teamId: z.uuid() }).strict(),
]);
export type WorkspaceSelection = z.infer<typeof workspaceSelectionSchema>;

export const personalFoldersQuerySchema = z.object({ path: z.string().max(500).optional() });
export const personalFoldersResponseSchema = z.object({ folders: z.array(z.string()) });

/** Browser recovery descriptor; contains configuration only, never uploaded data. */
export const pendingCreationSchema = z
  .object({
    operationId: z.uuid(),
    kind: z.enum(['chat', 'work']).optional(),
    profile: z.enum(['professional', 'companion']).optional(),
    policy: z.string().min(1).max(4000),
    workspace: workspaceSelectionSchema.optional(),
    title: z.string().max(200).optional(),
  })
  .strict();

export {
  workspacePathSchema,
  workspaceDirectorySchema,
  readFileResultSchema,
} from '@trinity-harness/contracts';
export type { WorkspaceDirectory, ReadFileResult } from '@trinity-harness/contracts';

export {
  workspaceDocumentRequestSchema,
  workspaceDocumentSchema,
} from '@trinity-harness/contracts';
export type { WorkspaceDocumentRequest, WorkspaceDocument } from '@trinity-harness/contracts';

import {
  artifactHistorySchema,
  artifactLineageSchema,
  artifactRevisionSchema,
  workspaceDurabilityStatusSchema,
  workspaceRevisionDetailsSchema,
  workspaceRevisionSchema,
} from '@trinity-harness/contracts';

export const publicWorkspaceRevisionSchema = workspaceRevisionSchema.omit({
  manifestUri: true,
  changesUri: true,
});
export const publicWorkspaceRevisionDetailsSchema = workspaceRevisionDetailsSchema.extend({
  revision: publicWorkspaceRevisionSchema,
});
export const publicWorkspaceDurabilityStatusSchema = workspaceDurabilityStatusSchema.extend({
  latestRevision: publicWorkspaceRevisionSchema.optional(),
});
export const workspaceRevisionListResponseSchema = z
  .object({
    revisions: z.array(publicWorkspaceRevisionSchema).max(100),
    status: publicWorkspaceDurabilityStatusSchema,
  })
  .strict();
export const workspaceArtifactListResponseSchema = z
  .object({
    lineages: z.array(artifactLineageSchema).max(20),
    revisions: z.array(artifactRevisionSchema).max(1000),
    truncated: z.boolean().optional(),
  })
  .strict();
export const workspaceArtifactHistoryResponseSchema = artifactHistorySchema;
export const workspaceRevisionActionSchema = z.object({ operationId: z.uuid() }).strict();
export const workspaceRevisionRestoreResponseSchema = z
  .object({
    safety: publicWorkspaceRevisionSchema,
    restored: publicWorkspaceRevisionSchema,
  })
  .strict();
export const artifactContentResponseSchema = z
  .object({
    revision: artifactRevisionSchema,
    base64: z.string().max(7 * 1024 * 1024),
  })
  .strict();
export type PublicWorkspaceRevision = z.infer<typeof publicWorkspaceRevisionSchema>;
export type WorkspaceRevisionListResponse = z.infer<typeof workspaceRevisionListResponseSchema>;
export type WorkspaceArtifactListResponse = z.infer<typeof workspaceArtifactListResponseSchema>;
export type WorkspaceRevisionAction = z.infer<typeof workspaceRevisionActionSchema>;
export type ArtifactContentResponse = z.infer<typeof artifactContentResponseSchema>;
