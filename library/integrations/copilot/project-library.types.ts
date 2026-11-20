export type ProjectLibraryPreview = 'image' | 'pdf' | 'html' | 'video' | 'audio';

export interface ProjectLibraryItem {
  path: string;
  title: string;
  tags?: string[];
  format: string;
  mediaType: string;
  byteSize: number;
  modifiedAt: string;
  url: string;
  previewType?: ProjectLibraryPreview;
  previewUrl?: string;
  previewPages?: string[];
  slides?: Array<{ title: string; text: string[] }>;
  detail?: string;
}

export interface ProjectLibrary {
  projectId: string;
  items: ProjectLibraryItem[];
}
