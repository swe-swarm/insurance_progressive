import path from 'node:path';
import { realpath } from 'node:fs/promises';
import {
  audienceProfiles,
  materializeAudienceViews,
  readProjectAudience,
  saveProjectAudience
} from '../../../packages/core/src/audience-perspective.ts';
import type { AudienceProfile } from '../../../packages/core/src/audience-perspective.ts';
import { isProjectDirectory, safePath } from './helpers.ts';

/** Resolve the exact project, including nested customer project IDs, without accepting an output folder or a junction. */
export async function projectRoot(workspace: string, projectId: string) {
  if (
    !projectId ||
    /[\\:\x00-\x1f]/.test(projectId) ||
    projectId.split('/').some((p) => !p || p.startsWith('.') || /[ .]$/.test(p))
  )
    throw new Error('invalid_audience_project');
  const root = path.join(await realpath(workspace), 'projects', projectId);
  const resolved = await realpath(await safePath(workspace, root, { mustExist: true }));
  if (path.relative(root, resolved) !== '' || !(await isProjectDirectory(resolved)))
    throw new Error('audience_project_not_found');
  return resolved;
}

export async function projectAudience(workspace: string, projectId: string, update?: Record<string, unknown>) {
  const root = await projectRoot(workspace, projectId);
  let settings = await readProjectAudience(root);
  if (update) {
    for (const key of Object.keys(update))
      if (!['profile', 'label', 'context'].includes(key)) throw new Error(`invalid_audience_option: ${key}`);
    if (typeof update.profile !== 'string' || !audienceProfiles.includes(update.profile as AudienceProfile))
      throw new Error('invalid_audience_profile');
    if (update.label !== undefined && typeof update.label !== 'string') throw new Error('invalid_audience_label');
    if (update.context !== undefined && !['ebc', 'general'].includes(String(update.context)))
      throw new Error('invalid_audience_context');
    settings = await saveProjectAudience(root, {
      profile: update.profile as AudienceProfile,
      label: update.label as string | undefined,
      context: (update.context as 'ebc' | 'general' | undefined) ?? settings.context
    });
    try {
      const views = await materializeAudienceViews(root, settings, { projectId });
      return {
        projectId,
        settings,
        ready: true,
        contentDigest: views.contentDigest,
        domainDigest: views.domainDigest,
        files: views.files.map((name) => `projects/${projectId}/release/outputs/audience/${settings.profile}/${name}`)
      };
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'audience_content_not_ready') throw error;
      return { projectId, settings, ready: false, files: [] };
    }
  }
  return { projectId, settings };
}
