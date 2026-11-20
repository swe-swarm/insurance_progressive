/** Portable project output metadata for the desktop Library and agent consumers. */
export interface ProjectCardSource {
  projectId: string;
  path: string;
  title: string;
  format: string;
  mediaType: string;
  byteSize: number;
  modifiedAt: string;
  detail?: string;
  tags?: string[];
  previewUrl?: string;
  previewPages?: readonly string[];
  slides?: ReadonlyArray<unknown>;
}

export const projectCardSchema = 'a2swe:///schemas/project-output-card.v1.json';
export const projectCardRefreshMs = 15000;
export type ProjectCardAction = 'preview' | 'open' | 'download';

export function createProjectOutputCard(source: ProjectCardSource) {
  const { projectId, path, title, format, mediaType, byteSize, modifiedAt } = source;
  const prefix = `projects/${projectId}/`;
  if (
    !projectId ||
    !path.startsWith(prefix) ||
    path.length === prefix.length ||
    /[\\:\x00-\x1f]/.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error('Invalid project output reference');
  }
  const actions: ProjectCardAction[] = ['open', 'download'];
  if (source.previewUrl || source.previewPages?.length || source.slides?.length) actions.unshift('preview');
  return {
    $schema: projectCardSchema,
    type: 'ProjectOutputCard' as const,
    version: '1.0',
    id: 'a2swe:///' + path.split('/').map(encodeURIComponent).join('/'),
    projectId,
    front: { title, ...(source.detail ? { detail: source.detail } : {}) },
    back: {
      path,
      format,
      mediaType,
      byteSize,
      modifiedAt,
      ...(source.tags?.length ? { tags: Array.from(new Set(source.tags)) } : {})
    },
    layout: { type: 'adaptive-flipcard', faces: ['front', 'back'] },
    refresh: { method: 'library.project', intervalMs: projectCardRefreshMs },
    actions
  };
}
