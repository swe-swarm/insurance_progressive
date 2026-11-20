# Synthetic episode test sources

These two small, repository-authored source files support the portable
AgentYankers regression tests. They are byte-identical snapshots of the project's
original highlight composition and producer adapter. No customer capture,
recorded call, voice bank, trained model or credential is included.

Tests create the fictional Moonlight episode, consent records and synthetic WAV
in a temporary directory using core `writeFixtureEpisode()`. The generated audio
is an engineering fixture, not a person or model voice. Temporary episode review
and CLI checks run even when the framework archive's `projects/` directory is
empty. The producer dependency is intentionally external; its absence is tested
without echoing environment secrets.
