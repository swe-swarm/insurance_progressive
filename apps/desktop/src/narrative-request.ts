import type {
  BobCharacterDefinition,
  BobNarrativeVariantInput,
  BobSpeechConfig,
  BobRoleVoice,
} from "../../../packages/core/src/contracts.generated.ts";

export const NARRATIVE_TONE_OPTIONS = [
  { id: "deadpan-corporate", label: "Deadpan corporate" },
  { id: "dry", label: "Dry" },
  { id: "warm", label: "Warm" },
  { id: "curious", label: "Curious" },
  { id: "neutral", label: "Neutral" },
] as const satisfies readonly {
  id: NonNullable<BobNarrativeVariantInput["tone"]>;
  label: string;
}[];
export const ORIGINAL_NARRATIVE_PACK = "a2swe-original-office-v1";
export const NEW_NARRATIVE_DEFAULTS = {
  enabled: true,
  mode: "all",
  stylePreset: "deadpan-corporate",
  reviewRequired: true,
  demoPolicy: "authentic-only",
  durationTargetSeconds: 30,
  characterPackId: ORIGINAL_NARRATIVE_PACK,
  tone: "deadpan-corporate",
  storyboardStyle: "cutout-office",
} satisfies BobNarrativeVariantInput;

export function originalNarrativeCast(): BobCharacterDefinition[] {
  return [
    {
      characterId: "narrator",
      name: "Narrator",
      role: "narrator",
      voiceProfileId: "af_heart",
      wardrobeLabel: "Narrator",
      designOrigin: "original",
      designAssetId: null,
    },
    {
      characterId: "rae",
      name: "Rae",
      role: "lead",
      voiceProfileId: "af_sarah",
      wardrobeLabel: "Team",
      designOrigin: "original",
      designAssetId: null,
    },
    {
      characterId: "quinn",
      name: "Quinn",
      role: "guide",
      voiceProfileId: "am_eric",
      wardrobeLabel: "Guide",
      designOrigin: "original",
      designAssetId: null,
    },
  ];
}

/** The exact authored narrative payload used by NewProject, separate from legacy omission. */
type NarrativeRequestDraft = Omit<
  BobNarrativeVariantInput,
  "cast" | "speech"
> & {
  cast?: BobCharacterDefinition[];
  speech?: Omit<BobSpeechConfig, "roleVoices"> & {
    roleVoices?: BobRoleVoice[];
  };
};
export function newProjectNarrativeRequest(
  overrides: NarrativeRequestDraft = {},
): BobNarrativeVariantInput {
  if (overrides.enabled === false) return { enabled: false, mode: "classic" };
  const cast = overrides.cast ?? originalNarrativeCast();
  return {
    ...NEW_NARRATIVE_DEFAULTS,
    ...overrides,
    cast,
    speech: overrides.speech ?? {
      provider: "kokoro_onnx",
      roleVoices: cast.map((character) => ({
        speakerId: character.characterId,
        voiceProfileId: character.voiceProfileId,
      })),
      voiceClone: false,
    },
  } as BobNarrativeVariantInput;
}
