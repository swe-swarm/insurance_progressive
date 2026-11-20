---
title: progressive-insurance-copilot-transformation render analysis
description: Measured audio, spectrogram and video-layer comparison for every progressive-insurance-copilot-transformation revision.
---

## Method

Every revision video is decoded with FFmpeg and measured with the core `media-analyze` method. Spectrograms use a Hann window, logarithmic magnitude and a 120 dB range, with frequency, time and dBFS legends. Loudness uses ITU-R BS.1770 (EBU R128). Video layers are measured per layout zone as frame-to-frame motion and edge detail.

The video spectrogram is the visual counterpart of the audio spectrogram. Each pixel's brightness is a signal sampled at the frame rate, and a short-time Fourier transform of every pixel, averaged per layout zone, shows the temporal frequencies each layer carries. Scene and caption changes appear as broadband bursts, eased animation below 2 Hz, and flicker or shimmer as sustained narrow lines. The spatial spectrogram shows horizontal detail per content band over time; the fine-detail share above 0.18 cycles per pixel tracks text sharpness and density.

These are objective measurements. They do not replace listening and viewing.

## Revisions

| Revision | Status | Output | Voice | Size | Duration | LUFS | True peak | Pause floor | Speech HF>8k | Longest pause | Flicker | Motion <2 Hz | Body detail | Findings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| progressive-insurance-copilot-transformation-2026-01 | superseded | progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx.mp4 | am_michael / kokoro_onnx | 1920x1080 | 189.1 s | -16.0 | -1.5 dBTP | -61.4 dBFS | 0.33% | 1.65 s | 0.00 s | 87.5% | 22.3% | none |
| progressive-insurance-copilot-transformation-2026-02 | superseded | progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx.mp4 | flo_voice / kokoro_onnx | 1920x1080 | 197.7 s | -16.1 | -1.5 dBTP | -79.9 dBFS | 1.39% | 1.65 s | 0.00 s | 92.1% | 24.8% | none |
| progressive-insurance-copilot-transformation-2026-03 | superseded | progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx.mp4 | af_sarah / kokoro_onnx | 1920x1080 | 286.3 s | -16.1 | -1.5 dBTP | -83.9 dBFS | 0.97% | 2.10 s | 0.00 s | 88.1% | 21.1% | warning:hum |
| progressive-insurance-copilot-transformation-2026-04 | superseded | progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx.mp4 | am_eric / kokoro_onnx | 1920x1080 | 124.7 s | -16.0 | -1.5 dBTP | -70.3 dBFS | 0.07% | 1.35 s | 0.00 s | 88.3% | 20.9% | warning:hum |
| progressive-insurance-copilot-transformation-2026-05 | current | progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx.mp4 | am_eric / kokoro_onnx | 1920x1080 | 165.3 s | -16.0 | -1.5 dBTP | -75.2 dBFS | 0.07% | 1.60 s | 0.00 s | 88.3% | 16.7% | none |

## Findings by revision

### progressive-insurance-copilot-transformation-2026-01 progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx.mp4

* info: Left and right channels carry identical mono narration.
* info: No visible motion for 11.033 s from 1.167 s.
* info: No visible motion for 8.933 s from 38.6 s.
* info: No visible motion for 11.467 s from 47.533 s.
* info: No visible motion for 10.7 s from 68.667 s.
* info: No visible motion for 8.6 s from 83 s.
* info: No visible motion for 11.2 s from 91.6 s.
* info: No visible motion for 11.733 s from 104.967 s.
* info: No visible motion for 10.4 s from 124.467 s.
* info: No visible motion for 11.3 s from 144.4 s.
* info: No visible motion for 8.633 s from 170.967 s.

Evidence: [analysis](progressive-insurance-copilot-transformation-2026-01/progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx/analysis.json), [spectrogram](progressive-insurance-copilot-transformation-2026-01/progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx/spectrogram.jpg), [speech spectrogram](progressive-insurance-copilot-transformation-2026-01/progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx/spectrogram-speech.jpg), [video spectrogram](progressive-insurance-copilot-transformation-2026-01/progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx/video-spectrogram.jpg), [spatial spectrogram](progressive-insurance-copilot-transformation-2026-01/progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx/spatial-spectrogram.jpg), [layers](progressive-insurance-copilot-transformation-2026-01/progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx/layers.png), [frames](progressive-insurance-copilot-transformation-2026-01/progressive-insurance-copilot-transformation-2026-01-am_michael-kokoro_onnx/contact-sheet.jpg).

### progressive-insurance-copilot-transformation-2026-02 progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx.mp4

* info: Left and right channels carry identical mono narration.
* info: No visible motion for 8.167 s from 8.967 s.
* info: No visible motion for 10.9 s from 117.5 s.
* info: No visible motion for 10.1 s from 136.733 s.
* info: No visible motion for 8.467 s from 177.6 s.

Evidence: [analysis](progressive-insurance-copilot-transformation-2026-02/progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx/analysis.json), [spectrogram](progressive-insurance-copilot-transformation-2026-02/progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx/spectrogram.jpg), [speech spectrogram](progressive-insurance-copilot-transformation-2026-02/progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx/spectrogram-speech.jpg), [video spectrogram](progressive-insurance-copilot-transformation-2026-02/progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx/video-spectrogram.jpg), [spatial spectrogram](progressive-insurance-copilot-transformation-2026-02/progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx/spatial-spectrogram.jpg), [layers](progressive-insurance-copilot-transformation-2026-02/progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx/layers.png), [frames](progressive-insurance-copilot-transformation-2026-02/progressive-insurance-copilot-transformation-2026-02-flo_voice-kokoro_onnx/contact-sheet.jpg).

### progressive-insurance-copilot-transformation-2026-03 progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx.mp4

* warning: Tonal component at 120 Hz is 12.88 dB above neighbors.
* info: Left and right channels carry identical mono narration.
* info: No visible motion for 15.567 s from 7.167 s.
* info: No visible motion for 8.7 s from 25.833 s.
* info: No visible motion for 14.667 s from 34.533 s.
* info: No visible motion for 9.333 s from 69.267 s.
* info: No visible motion for 11.467 s from 97.8 s.
* info: No visible motion for 10.2 s from 115.5 s.
* info: No visible motion for 9.933 s from 125.7 s.
* info: No visible motion for 10.167 s from 135.633 s.
* info: No visible motion for 10.267 s from 145.8 s.
* info: No visible motion for 9.967 s from 203.933 s.
* info: No visible motion for 13.033 s from 224.733 s.

Evidence: [analysis](progressive-insurance-copilot-transformation-2026-03/progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx/analysis.json), [spectrogram](progressive-insurance-copilot-transformation-2026-03/progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx/spectrogram.jpg), [speech spectrogram](progressive-insurance-copilot-transformation-2026-03/progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx/spectrogram-speech.jpg), [video spectrogram](progressive-insurance-copilot-transformation-2026-03/progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx/video-spectrogram.jpg), [spatial spectrogram](progressive-insurance-copilot-transformation-2026-03/progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx/spatial-spectrogram.jpg), [layers](progressive-insurance-copilot-transformation-2026-03/progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx/layers.png), [frames](progressive-insurance-copilot-transformation-2026-03/progressive-insurance-copilot-transformation-2026-03-af_sarah-kokoro_onnx/contact-sheet.jpg).

### progressive-insurance-copilot-transformation-2026-04 progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx.mp4

* warning: Tonal component at 100 Hz is 13.45 dB above neighbors.
* info: Left and right channels carry identical mono narration.
* info: No visible motion for 8.3 s from 1.667 s.

Evidence: [analysis](progressive-insurance-copilot-transformation-2026-04/progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx/analysis.json), [spectrogram](progressive-insurance-copilot-transformation-2026-04/progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx/spectrogram.jpg), [speech spectrogram](progressive-insurance-copilot-transformation-2026-04/progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx/spectrogram-speech.jpg), [video spectrogram](progressive-insurance-copilot-transformation-2026-04/progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx/video-spectrogram.jpg), [spatial spectrogram](progressive-insurance-copilot-transformation-2026-04/progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx/spatial-spectrogram.jpg), [layers](progressive-insurance-copilot-transformation-2026-04/progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx/layers.png), [frames](progressive-insurance-copilot-transformation-2026-04/progressive-insurance-copilot-transformation-2026-04-am_eric-kokoro_onnx/contact-sheet.jpg).

### progressive-insurance-copilot-transformation-2026-05 progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx.mp4

* info: Left and right channels carry identical mono narration.
* info: No visible motion for 9.833 s from 3.033 s.
* info: No visible motion for 8.5 s from 82.6 s.

Evidence: [analysis](progressive-insurance-copilot-transformation-2026-05/progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx/analysis.json), [spectrogram](progressive-insurance-copilot-transformation-2026-05/progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx/spectrogram.jpg), [speech spectrogram](progressive-insurance-copilot-transformation-2026-05/progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx/spectrogram-speech.jpg), [video spectrogram](progressive-insurance-copilot-transformation-2026-05/progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx/video-spectrogram.jpg), [spatial spectrogram](progressive-insurance-copilot-transformation-2026-05/progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx/spatial-spectrogram.jpg), [layers](progressive-insurance-copilot-transformation-2026-05/progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx/layers.png), [frames](progressive-insurance-copilot-transformation-2026-05/progressive-insurance-copilot-transformation-2026-05-am_eric-kokoro_onnx/contact-sheet.jpg).

## Comparison images

* [Spectrogram stack](spectrogram-stack.jpg)
* [Video spectrogram stack](video-spectrogram-stack.jpg)
* [Spatial spectrogram stack](spatial-spectrogram-stack.jpg)
* [Frame grid](frames-grid.jpg)
* [Layer activity stack](layers-stack.jpg)
