---
title: custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822 render analysis
description: Measured audio, spectrogram and video-layer comparison for every custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822 revision.
---

## Method

Every revision video is decoded with FFmpeg and measured with the core `media-analyze` method. Spectrograms use a Hann window, logarithmic magnitude and a 120 dB range, with frequency, time and dBFS legends. Loudness uses ITU-R BS.1770 (EBU R128). Video layers are measured per layout zone as frame-to-frame motion and edge detail.

The video spectrogram is the visual counterpart of the audio spectrogram. Each pixel's brightness is a signal sampled at the frame rate, and a short-time Fourier transform of every pixel, averaged per layout zone, shows the temporal frequencies each layer carries. Scene and caption changes appear as broadband bursts, eased animation below 2 Hz, and flicker or shimmer as sustained narrow lines. The spatial spectrogram shows horizontal detail per content band over time; the fine-detail share above 0.18 cycles per pixel tracks text sharpness and density.

These are objective measurements. They do not replace listening and viewing.

## Revisions

| Revision | Status | Output | Voice | Size | Duration | LUFS | True peak | Pause floor | Speech HF>8k | Longest pause | Flicker | Motion <2 Hz | Body detail | Findings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01 | current | custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01.mp4 | am_michael / kokoro_onnx | 1920x1080 | 118.4 s | -16.0 | -1.5 dBTP | -60.5 dBFS | 0.36% | 1.65 s | 0.00 s | 87.9% | 20.7% | none |

## Findings by revision

### custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01 custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01.mp4

* info: Left and right channels carry identical mono narration.
* info: No visible motion for 12.667 s from 1.6 s.
* info: No visible motion for 10.833 s from 19.433 s.
* info: No visible motion for 8.633 s from 30.267 s.
* info: No visible motion for 12.4 s from 55.133 s.
* info: No visible motion for 12.567 s from 79.633 s.
* info: No visible motion for 9.833 s from 99.933 s.
* info: No visible motion for 8.067 s from 109.767 s.

Evidence: [analysis](custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/analysis.json), [spectrogram](custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/spectrogram.jpg), [speech spectrogram](custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/spectrogram-speech.jpg), [video spectrogram](custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/video-spectrogram.jpg), [spatial spectrogram](custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/spatial-spectrogram.jpg), [layers](custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/layers.png), [frames](custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/custom-copilot-studio-agent-plugins-workflows-apps-and-a-7c532e0822-2026-01/contact-sheet.jpg).

## Comparison images

* [Spectrogram stack](spectrogram-stack.jpg)
* [Video spectrogram stack](video-spectrogram-stack.jpg)
* [Spatial spectrogram stack](spatial-spectrogram-stack.jpg)
* [Frame grid](frames-grid.jpg)
* [Layer activity stack](layers-stack.jpg)
