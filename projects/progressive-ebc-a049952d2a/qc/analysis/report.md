---
title: progressive-ebc-a049952d2a render analysis
description: Measured audio, spectrogram and video-layer comparison for every progressive-ebc-a049952d2a revision.
---

## Method

Every revision video is decoded with FFmpeg and measured with the core `media-analyze` method. Spectrograms use a Hann window, logarithmic magnitude and a 120 dB range, with frequency, time and dBFS legends. Loudness uses ITU-R BS.1770 (EBU R128). Video layers are measured per layout zone as frame-to-frame motion and edge detail.

The video spectrogram is the visual counterpart of the audio spectrogram. Each pixel's brightness is a signal sampled at the frame rate, and a short-time Fourier transform of every pixel, averaged per layout zone, shows the temporal frequencies each layer carries. Scene and caption changes appear as broadband bursts, eased animation below 2 Hz, and flicker or shimmer as sustained narrow lines. The spatial spectrogram shows horizontal detail per content band over time; the fine-detail share above 0.18 cycles per pixel tracks text sharpness and density.

These are objective measurements. They do not replace listening and viewing.

## Revisions

| Revision | Status | Output | Voice | Size | Duration | LUFS | True peak | Pause floor | Speech HF>8k | Longest pause | Flicker | Motion <2 Hz | Body detail | Findings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| progressive-ebc-a049952d2a-2026-01 | superseded | progressive-ebc-a049952d2a-2026-01.mp4 | am_michael / kokoro_onnx | 1920x1080 | 111.9 s | -16.0 | -1.5 dBTP | -63.8 dBFS | 0.32% | 1.63 s | 0.00 s | 87.8% | 22.2% | none |
| progressive-ebc-a049952d2a-2026-02 | superseded | progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx.mp4 | am_michael / kokoro_onnx | 1920x1080 | 40.7 s | -16.0 | -1.5 dBTP | -71.5 dBFS | 0.29% | 1.63 s | 0.00 s | 87.9% | 21.3% | none |
| progressive-ebc-a049952d2a-2026-03 | current | progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx.mp4 | am_michael / kokoro_onnx | 1920x1080 | 44.1 s | -16.1 | -1.5 dBTP | -67.5 dBFS | 0.32% | 1.65 s | 0.00 s | 87.7% | 20.8% | none |
| progressive-ebc-a049952d2a-2026-03 | current | progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1.mp4 | am_michael / kokoro_onnx | 1920x1080 | 44.1 s | -16.1 | -1.5 dBTP | -67.5 dBFS | 0.32% | 1.65 s | 0.00 s | 87.6% | 21.0% | none |
| progressive-ebc-a049952d2a-2026-03 | current | progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2.mp4 | am_michael / kokoro_onnx | 1920x1080 | 44.1 s | -16.1 | -1.5 dBTP | -67.5 dBFS | 0.32% | 1.65 s | 0.00 s | 87.5% | 6.6% | none |

## Findings by revision

### progressive-ebc-a049952d2a-2026-01 progressive-ebc-a049952d2a-2026-01.mp4

* info: Left and right channels carry identical mono narration.
* info: No visible motion for 13.4 s from 5.933 s.
* info: No visible motion for 8.6 s from 32.467 s.
* info: No visible motion for 12.6 s from 58.367 s.

Evidence: [analysis](progressive-ebc-a049952d2a-2026-01/progressive-ebc-a049952d2a-2026-01/analysis.json), [spectrogram](progressive-ebc-a049952d2a-2026-01/progressive-ebc-a049952d2a-2026-01/spectrogram.jpg), [speech spectrogram](progressive-ebc-a049952d2a-2026-01/progressive-ebc-a049952d2a-2026-01/spectrogram-speech.jpg), [video spectrogram](progressive-ebc-a049952d2a-2026-01/progressive-ebc-a049952d2a-2026-01/video-spectrogram.jpg), [spatial spectrogram](progressive-ebc-a049952d2a-2026-01/progressive-ebc-a049952d2a-2026-01/spatial-spectrogram.jpg), [layers](progressive-ebc-a049952d2a-2026-01/progressive-ebc-a049952d2a-2026-01/layers.png), [frames](progressive-ebc-a049952d2a-2026-01/progressive-ebc-a049952d2a-2026-01/contact-sheet.jpg).

### progressive-ebc-a049952d2a-2026-02 progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx.mp4

* info: Left and right channels carry identical mono narration.

Evidence: [analysis](progressive-ebc-a049952d2a-2026-02/progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx/analysis.json), [spectrogram](progressive-ebc-a049952d2a-2026-02/progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx/spectrogram.jpg), [speech spectrogram](progressive-ebc-a049952d2a-2026-02/progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx/spectrogram-speech.jpg), [video spectrogram](progressive-ebc-a049952d2a-2026-02/progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx/video-spectrogram.jpg), [spatial spectrogram](progressive-ebc-a049952d2a-2026-02/progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx/spatial-spectrogram.jpg), [layers](progressive-ebc-a049952d2a-2026-02/progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx/layers.png), [frames](progressive-ebc-a049952d2a-2026-02/progressive-ebc-a049952d2a-2026-02-am_michael-kokoro_onnx/contact-sheet.jpg).

### progressive-ebc-a049952d2a-2026-03 progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx.mp4

* info: Left and right channels carry identical mono narration.

Evidence: [analysis](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx/analysis.json), [spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx/spectrogram.jpg), [speech spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx/spectrogram-speech.jpg), [video spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx/video-spectrogram.jpg), [spatial spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx/spatial-spectrogram.jpg), [layers](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx/layers.png), [frames](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx/contact-sheet.jpg).

### progressive-ebc-a049952d2a-2026-03 progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1.mp4

* info: Left and right channels carry identical mono narration.

Evidence: [analysis](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1/analysis.json), [spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1/spectrogram.jpg), [speech spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1/spectrogram-speech.jpg), [video spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1/video-spectrogram.jpg), [spatial spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1/spatial-spectrogram.jpg), [layers](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1/layers.png), [frames](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-1/contact-sheet.jpg).

### progressive-ebc-a049952d2a-2026-03 progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2.mp4

* info: Left and right channels carry identical mono narration.

Evidence: [analysis](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2/analysis.json), [spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2/spectrogram.jpg), [speech spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2/spectrogram-speech.jpg), [video spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2/video-spectrogram.jpg), [spatial spectrogram](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2/spatial-spectrogram.jpg), [layers](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2/layers.png), [frames](progressive-ebc-a049952d2a-2026-03/progressive-ebc-a049952d2a-2026-03-am_michael-kokoro_onnx-regen-2/contact-sheet.jpg).

## Comparison images

* [Spectrogram stack](spectrogram-stack.jpg)
* [Video spectrogram stack](video-spectrogram-stack.jpg)
* [Spatial spectrogram stack](spatial-spectrogram-stack.jpg)
* [Frame grid](frames-grid.jpg)
* [Layer activity stack](layers-stack.jpg)
