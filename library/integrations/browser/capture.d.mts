export function createCaptureTools(renderer: (element: HTMLElement, options?: Record<string, unknown>) => Promise<HTMLCanvasElement>): {
  open(workspace: HTMLElement, prefix?: string): void;
  dispose(): void;
};
