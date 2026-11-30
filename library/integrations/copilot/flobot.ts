import {readFile} from 'node:fs/promises';
import path from 'node:path';

const profiles = ['flobot-analyst', 'flobot-flashcard', 'flobot-swe', 'flobot-claims'] as const;

export async function flobotContext(workspace: string) {
  const profile = process.env.FLOBOT_PROFILE ?? 'flobot-analyst';
  if (!profiles.some(id => id === profile)) throw new Error('Unknown Flobot profile');
  const files = ['agent/account-context.md', `agent/profiles/${profile}.md`, 'agent/workflows/claims.md',
    'library/skills/copilot-studio-harness-picker/references/current-platform-context.md'];
  const context = await Promise.all(files.map(file => readFile(path.join(workspace, file), 'utf8')));
  return {profile, instructions: [`Selected Flobot profile: ${profile}`, ...context].join('\n\n')};
}
