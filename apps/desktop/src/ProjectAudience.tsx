import { useEffect, useState } from 'react';
import { bridgeRequest, isNative } from './bridge';
import { audienceLabels, audienceProfiles } from '../../../packages/core/src/audience-types';
import type { AudienceProfile, ProjectAudienceSettings } from '../../../packages/core/src/audience-types';

export function ProjectAudience({ projectId, onUpdated }: { projectId: string; onUpdated?: () => void }) {
  const [settings, setSettings] = useState<ProjectAudienceSettings>();
  const [profile, setProfile] = useState<AudienceProfile>('executive');
  const [context, setContext] = useState<'ebc' | 'general'>('general');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    setSettings(undefined);
    setMessage('');
    if (projectId && isNative)
      void bridgeRequest<{ settings: ProjectAudienceSettings }>('project.audience.get', { projectId })
        .then(({ settings: next }) => {
          if (active) {
            setSettings(next);
            setProfile(next.profile);
            setContext(next.context);
            setLabel(next.label);
          }
        })
        .catch((error) => {
          if (active) setMessage(String(error instanceof Error ? error.message : error));
        });
    return () => {
      active = false;
    };
  }, [projectId]);
  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const result = await bridgeRequest<{ settings: ProjectAudienceSettings; ready: boolean }>(
        'project.audience.set',
        { projectId, profile, context, label: label.trim() || audienceLabels[profile] }
      );
      setSettings(result.settings);
      setMessage(
        result.ready
          ? 'Audience saved. Present slides, human wiki and agent cards are available in Project outputs.'
          : 'Audience saved for future scripts, presentations and content. Views will appear when source content is ready.'
      );
      onUpdated?.();
    } catch (error) {
      setMessage(String(error instanceof Error ? error.message : error));
    } finally {
      setBusy(false);
    }
  }
  if (!projectId) return null;
  return (
    <details className="project-audience">
      <summary>Target audience{settings ? ` · ${settings.label}` : ''}</summary>
      <p>
        Adapt decision focus, questions and implications for video scripts, presentations and content. Research,
        canonical facts and content hashes stay unchanged. EBC means executive briefing context and defaults to C-suite;
        choose technical audiences explicitly.
      </p>
      <div className="audience-controls">
        <label>
          Audience perspective
          <select
            aria-label="Existing project audience"
            disabled={busy || !settings}
            value={profile}
            onChange={(event) => {
              const next = event.target.value as AudienceProfile;
              setProfile(next);
              setLabel(audienceLabels[next]);
            }}
          >
            {audienceProfiles.map((value) => (
              <option key={value} value={value}>
                {audienceLabels[value]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Briefing context
          <select
            aria-label="Existing project briefing context"
            disabled={busy || !settings}
            value={context}
            onChange={(event) => setContext(event.target.value as 'ebc' | 'general')}
          >
            <option value="general">General project</option>
            <option value="ebc">Executive briefing context (EBC)</option>
          </select>
        </label>
        <label>
          Audience label
          <input
            aria-label="Existing project audience label"
            maxLength={200}
            disabled={busy || !settings}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </label>
        <button className="secondary-button" disabled={busy || !settings || !isNative} onClick={() => void save()}>
          {busy ? 'Adapting…' : 'Save and adapt views'}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </details>
  );
}
