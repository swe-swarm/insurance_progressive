import type { BridgeEvent } from './types.ts';

/** SDK status events establish a session; other scoped events cannot leak across it. */
export function acceptsAgentEvent(event: BridgeEvent, scope: { sessionId?: string; projectId?: string }) {
  if (event.event === 'agent.status') return true;
  const data = event.data ?? {};
  if (typeof data.sessionId === 'string' && scope.sessionId && data.sessionId !== scope.sessionId) return false;
  if (typeof data.activeProjectId === 'string' && scope.projectId && data.activeProjectId !== scope.projectId)
    return false;
  return true;
}

/** The selected project's panels must not display another project's attached agent. */
export function selectedProjectAgent<
  T extends { messages: unknown[]; activities: unknown[]; permissions: unknown[]; inputs: unknown[] }
>(selectedProject: string, activeProjectId: string | undefined, agent: T): T {
  return selectedProject && selectedProject === activeProjectId
    ? agent
    : { ...agent, messages: [], activities: [], permissions: [], inputs: [] };
}
