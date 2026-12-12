import { posix } from 'node:path';
import type { ToolAssessment, ToolContext } from '@trinity-harness/contracts';

/** Literal path validation is a boundary check, never natural-language authority. */
export function assessWorkspacePath(path: string): ToolAssessment {
  if (
    !path ||
    path.length > 1000 ||
    Array.from(path).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
    /[*?{}()[\]\\!]/.test(path) ||
    posix.normalize(path) !== path ||
    path.startsWith('/') ||
    path
      .split('/')
      .some((part) => !part || part === '..' || part === '.' || part === 'model-context')
  )
    return {
      decision: 'unavailable',
      summary: 'Use a literal workspace-relative path outside private model-context storage.',
    };
  return { decision: 'allowed', summary: '' };
}

export async function assessFileChange(
  path: string,
  ctx: ToolContext,
  mustExist: boolean,
): Promise<ToolAssessment> {
  const valid = assessWorkspacePath(path);
  if (valid.decision !== 'allowed') return valid;
  if (!ctx.workspaceRevisionsAvailable)
    return {
      decision: 'unavailable',
      summary:
        'Workspace revisions are required before unapproved overwrite or deletion. Use a runtime with a configured revision service.',
    };
  const exists = mustExist || (await ctx.sandbox.glob(path)).includes(path);
  return {
    decision: 'allowed',
    summary: `${exists ? 'Change existing' : 'Create new'} workspace file “${path}”. Workspace revisions make this change recoverable.`,
  };
}

export async function assessTargetedEdit(
  args: { path: string; old_text: string; new_text: string },
  ctx: ToolContext,
): Promise<ToolAssessment> {
  return assessFileChange(args.path, ctx, true);
}
