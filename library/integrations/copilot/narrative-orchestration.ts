type NarrativeRequest = { narrativeVariants?: { enabled?: boolean; mode?: 'all' | 'classic' } };
type Command = 'variants-verify' | 'variant-produce';
type Result = { exitCode: number; stdout: string; stderr: string };
export async function ensureNarrativeVariants(
  request: NarrativeRequest,
  run: (command: Command) => Promise<Result>,
  progress: (message: string, status: 'running' | 'ready') => void = () => undefined
) {
  if (request.narrativeVariants?.enabled !== true && request.narrativeVariants?.mode !== 'all')
    return { status: 'disabled' as const };
  let parity = await run('variants-verify');
  if (parity.exitCode !== 0) {
    progress('Producing Classic, Character Story and Hybrid from the frozen project evidence.', 'running');
    const produced = await run('variant-produce');
    if (produced.exitCode !== 0)
      return {
        status: 'partial' as const,
        message: `Narrative variant production is partial; Classic is preserved. ${produced.stderr || produced.stdout || 'Inspect Narrative review for branch issues.'}`
      };
    parity = await run('variants-verify');
  }
  if (parity.exitCode !== 0)
    return {
      status: 'partial' as const,
      message: `Narrative variants are incomplete or stale: ${parity.stderr || parity.stdout || 'Variant parity verification failed.'}`
    };
  progress(
    'All three narrative treatments passed file and format verification and are ready for independent editorial review.',
    'ready'
  );
  return { status: 'ready' as const };
}
