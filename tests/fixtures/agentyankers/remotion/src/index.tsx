import React from 'react';
import { AbsoluteFill, Composition, registerRoot, useCurrentFrame } from 'remotion';

/** Keep this sentence identical to recording_disclosure() in DarbotLM/darbot-vllm. */
export const RECORDING_DISCLOSURE =
  'This is AgentYankers, an adult comedy podcast from DarbotLabs. This call is being recorded. You are on with an automated agent. Say stop if you want the call to end.';

export interface HighlightClip {
  id: string;
  title: string;
  startSeconds: number;
  endSeconds: number;
  durationInFrames: number;
  bars: number[];
}

export interface HighlightProps {
  title: string;
  showName: string;
  producer: string;
  disclosure: string;
  fps: number;
  durationInFrames: number;
  clips: HighlightClip[];
}

const DEFAULT_PROPS: HighlightProps = {
  title: 'Fixture highlight',
  showName: 'AgentYankers',
  producer: 'DarbotLabs',
  disclosure: RECORDING_DISCLOSURE,
  fps: 30,
  durationInFrames: 90,
  clips: [{
    id: 'clip-fixture',
    title: 'Fixture highlight',
    startSeconds: 0,
    endSeconds: 3,
    durationInFrames: 90,
    bars: [0.2, 0.45, 0.8, 0.55, 0.3]
  }]
};

export const Highlight: React.FC<HighlightProps> = ({ title, showName, producer, disclosure, clips }) => {
  const frame = useCurrentFrame();
  let cursor = 0;
  let clip = clips[0];
  let localFrame = frame;
  for (const item of clips) {
    if (frame < cursor + item.durationInFrames) {
      clip = item;
      localFrame = frame - cursor;
      break;
    }
    cursor += item.durationInFrames;
  }
  const bars = clip?.bars ?? [];
  const active = bars.length ? Math.min(bars.length - 1, Math.floor((localFrame / Math.max(1, clip?.durationInFrames ?? 1)) * bars.length)) : 0;
  const showDisclosure = localFrame < 45;
  return (
    <AbsoluteFill style={{ backgroundColor: '#1a0b12', color: '#f7f1e8', fontFamily: 'Georgia, serif' }}>
      <div style={{ position: 'absolute', top: 48, left: 72, right: 72 }}>
        <div style={{ letterSpacing: 4, fontSize: 18, textTransform: 'uppercase' }}>{showName}</div>
        <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.05 }}>{clip?.title ?? title}</div>
        <div style={{ marginTop: 12, fontSize: 22, opacity: 0.75 }}>{producer}</div>
      </div>
      <div style={{ position: 'absolute', left: 72, right: 72, bottom: 220, height: 280, display: 'flex', alignItems: 'flex-end', gap: 6 }}>
        {bars.map((level, index) => (
          <div key={`${clip?.id ?? 'clip'}-${index}`} style={{ flex: 1, height: `${Math.max(6, level * 100)}%`, background: index === active ? '#ff4d6d' : '#f2c14e', borderRadius: 4 }} />
        ))}
      </div>
      {showDisclosure ? (
        <div style={{ position: 'absolute', left: 72, right: 72, bottom: 48, padding: 24, background: 'rgba(0,0,0,0.72)', fontSize: 28, lineHeight: 1.35 }}>
          {disclosure}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

export const Root: React.FC = () => (
  <Composition
    id="AgentYankersHighlight"
    component={Highlight}
    durationInFrames={DEFAULT_PROPS.durationInFrames}
    fps={30}
    width={1920}
    height={1080}
    defaultProps={DEFAULT_PROPS}
    calculateMetadata={({ props }) => ({
      durationInFrames: Math.max(1, props.durationInFrames),
      fps: props.fps || 30,
      width: 1920,
      height: 1080
    })}
  />
);

registerRoot(Root);
