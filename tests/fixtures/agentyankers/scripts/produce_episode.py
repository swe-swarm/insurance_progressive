#!/usr/bin/env python3
"""Produce an AgentYankers episode from the DarbotLM/darbot-vllm dependency.

``genaid_audio.agentyankers`` stays in that private repo. Point PYTHONPATH at a
checkout of its main branch. Voice files stay in GENAID_VOICES_DIR and are not
copied. LiveKit, PersonaPlex, and VibeVoice secrets are environment variables.
This script redacts those values before it writes anything.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

SECRET_ENVS = (
    "LIVEKIT_URL",
    "LIVEKIT_API_KEY",
    "LIVEKIT_API_SECRET",
    "GENAID_PERSONAPLEX_MODEL_BASE",
    "GENAID_MODEL_BASE",
    "GENAID_VOICES_DIR",
)


def redact(text: str) -> str:
    redacted = text
    for name in SECRET_ENVS:
        value = os.environ.get(name, "")
        if len(value) >= 4:
            redacted = redacted.replace(value, f"${{{name}}}")
    return redacted


def secrets_leaked(text: str) -> list[str]:
    leaked: list[str] = []
    for name in SECRET_ENVS:
        value = os.environ.get(name, "")
        if len(value) >= 4 and value in text:
            leaked.append(name)
    return leaked


def dependency_missing() -> int:
    print(
        "AgentYankers is not importable. Set PYTHONPATH to a checkout of "
        "DarbotLM/darbot-vllm main (package genaid_audio). Do not vendor voice assets.",
        file=sys.stderr,
    )
    return 2


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Produce an AgentYankers dry-run episode or a redacted live call plan.")
    parser.add_argument("--out", required=True)
    parser.add_argument("--live", action="store_true", help="Prepare a LiveKit call plan and do not open a room.")
    parser.add_argument("--episode-id", default="ep-streetlight-feelings")
    args = parser.parse_args(argv)
    try:
        from genaid_audio.agentyankers import (
            AudioBank,
            EpisodePipeline,
            EpisodeRequest,
            FakeVibeVoiceRenderer,
            ScriptedMarkLine,
            ScriptedMarkTurnSource,
            assert_no_phone_numbers,
            live_runner,
            load_example_bundle,
            offline_runner,
            recording_disclosure,
            require_publish_consent,
        )
    except ImportError:
        return dependency_missing()

    bundle = load_example_bundle()
    destination = Path(args.out)
    destination.mkdir(parents=True, exist_ok=True)

    if args.live:
        runner = live_runner(catalog=bundle.voices)
        scripted = bundle.scripted.calls[0]
        mark = bundle.mark(scripted.mark_id)
        require_publish_consent(mark)
        prepared = runner.prepare_call(bundle.premise, bundle.persona(scripted.agent_name), mark)
        payload = redact(json.dumps(prepared.to_json(), indent=2, sort_keys=True))
        leaked = secrets_leaked(payload)
        if leaked:
            print("Refusing to write live credentials: " + ", ".join(leaked) + ".", file=sys.stderr)
            return 4
        (destination / "prepared-call.json").write_text(payload + "\n", encoding="utf-8")
        print(json.dumps({
            "status": "prepared",
            "room_opened": False,
            "disclosure": recording_disclosure(),
            "out": str(destination / "prepared-call.json"),
        }))
        return 0

    bank = AudioBank()
    runner = offline_runner(catalog=bundle.voices)
    sessions = []
    for scripted in bundle.scripted.calls:
        mark = bundle.mark(scripted.mark_id)
        require_publish_consent(mark)
        source = ScriptedMarkTurnSource([
            ScriptedMarkLine(reply.text, tuple(reply.tags)) for reply in scripted.replies
        ])
        sessions.append(runner.run_call(
            bundle.premise, bundle.persona(scripted.agent_name), mark, source, bank
        ))
    request = EpisodeRequest(
        episode_id=args.episode_id,
        title=bundle.premise.title,
        premise=bundle.premise,
        host=bundle.host,
        marks=list(bundle.marks.marks),
        sessions=sessions,
        max_highlights=2,
        seed=0,
    )
    export = EpisodePipeline(FakeVibeVoiceRenderer(), bundle.voices).assemble(request, bank)
    written = export.write(destination)
    ledger = {
        "schema": "agentyankers/publish-consent/v1",
        "episode_id": args.episode_id,
        "sessions": [
            {
                "session_id": session.session_id,
                "mark_id": session.mark_id,
                "status": session.status,
                "disclosure_played": session.disclosure_played,
                "disclosure_text": next(
                    turn.text for turn in session.transcript if turn.speaker_role == "disclosure"
                ),
                "consent_snapshot": {
                    "opted_in": session.consent_snapshot.opted_in,
                    "consent_id": session.consent_snapshot.consent_id,
                    "scope": session.consent_snapshot.scope,
                    "disclosure_accepted": session.consent_snapshot.disclosure_accepted,
                },
            }
            for session in sessions
        ],
    }
    marks_payload = bundle.marks.model_dump(mode="json")
    assert_no_phone_numbers(ledger, field="consent ledger")
    assert_no_phone_numbers(marks_payload, field="mark index")
    ledger_text = redact(json.dumps(ledger, indent=2, sort_keys=True) + "\n")
    marks_text = redact(json.dumps(marks_payload, indent=2, sort_keys=True) + "\n")
    leaked = secrets_leaked(ledger_text + marks_text)
    if leaked:
        print("Refusing to write live credentials: " + ", ".join(leaked) + ".", file=sys.stderr)
        return 4
    (destination / "sessions.json").write_text(ledger_text, encoding="utf-8")
    (destination / "marks.json").write_text(marks_text, encoding="utf-8")
    print(json.dumps({
        "status": "dry_run",
        "episode_id": args.episode_id,
        "out": str(destination),
        "files": sorted(Path(path).name for path in written.values()),
        "marks": [item["mark_id"] for item in ledger["sessions"]],
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
