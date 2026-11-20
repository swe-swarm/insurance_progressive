# Local voice catalog

`voice-profiles.json` is the shared registry consumed by the desktop voice menu,
CLI and core production narration. It contains every English stock pack in the
pinned Kokoro v1 bank (20 US, 8 UK), all nine Gen-Audio agent personas, and
`flo_voice`. The default remains `am_michael`.

Gen-Audio supplies persona names and descriptions in
`crates/gen-audio-core/src/catalog.rs`. Alice (`af_heart`) and Frank
(`am_michael`) preserve its explicit pack references. Other mappings are a2swe
stock-pack interpretations: Anton/`am_eric`, Khortana/`af_kore`,
Rocky/`am_onyx`, Optimus/`am_fenrir`, Nova/`af_nova`, Ivo/`am_echo`,
Sable/`af_nicole`. These aliases are working synthesis recipes, not recordings
of upstream actors. VibeVoice, livevoice and PersonaPlex assets are not relabeled
as Kokoro voices; multilingual packs outside English are not exposed by this
English-only production path.

`flo_voice` mixes 55% `af_bella`, 30% `af_sarah` and 15% `af_heart`, with a
1.08 default speed. The artistic direction is a bright, friendly American
commercial spokesperson. This is an original synthetic stock blend, not Flo,
Stephanie Courtney, or Progressive audio; no reference recording or clone is
used and perceived similarity is not verified.

The generated producer implements Gen-Audio's `blend_vectors` weighted float32
sum of equal-shaped Kokoro tensors. Both torch and ONNX receive the same resolved
tensor and Misaki phonemes. Metadata records the profile recipe, tensor and
phoneme hashes, installed fork provenance, pinned model hashes and raw/mastered
audio measurements. Invalid weights, missing packs, mixed languages, duplicate
parts, non-finite data and tensor shape mismatches fail before inference.
A canonical `voice.speed` overrides the profile's default speed.

```powershell
npm run a2swe -- voice-profiles
npm run a2swe -- audio-render --root PROJECT --engine both --voice flo_voice
```

Use `ContentIR.voice.profileId: "flo_voice"` for video production. The same
resolver is used by audio auditions and core-generated MP4 narration. Select a
voice under the new project's Pro controls. No Gen-Audio checkout or additional
runtime install is required after the catalog integration.
