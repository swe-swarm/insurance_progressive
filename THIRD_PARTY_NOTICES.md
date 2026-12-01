# Third-party notices

## html2canvas MIT license

Desktop and portable workspace capture uses html2canvas 1.4.1
(<https://html2canvas.hertzen.com/>). The portable files also embed this notice.

Copyright (c) 2012 Niklas von Hertzen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to
do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Microsoft Ignite reference media

The images, product demonstration videos, posters, transcripts, captions and
audio in `projects/claims-assistant-for-progressive-insurance/intake/ignite-2026/assets`
originate from Microsoft's November 17, 2026 article by Jared Spataro:
<https://www.microsoft.com/en-us/copilot/blog/2026/11/17/copilot-at-microsoft-ignite-expanding-whats-possible-with-intelligence-built-for-work/>.

Attribution: Microsoft. Imported for this requested adaptation after the user
confirmed permission to reuse the article's images and videos. That confirmation
is not a public-domain designation, a blanket redistribution license or editorial
approval. These assets are not covered by the ReelMimic MIT notice below.
The intake manifest records source URLs, SHA-256 receipts and permitted editorial
uses. Portable HTML includes reduced image previews and muted source-video
excerpts; full-resolution originals and accessibility resources remain in intake.

The claims-handler scenarios are original proposed workflows. Microsoft footage,
other customers' metrics and publisher artwork do not establish Progressive
deployment, results, access to previews or endorsement.

`packages/core/src/visual-fingerprint.ts` adapts CIELAB histogram comparison,
coarse frame descriptors, and descriptive visual metrics from ReelMimic's
`video-clone/scripts/perception/look.py`, `perception/fingerprint.py`,
`perception/distance.py`, and `scripts/analyze.py` at commit
`d445b23f404dc6f577b8fdff50255fdbf85d1e97`:
<https://github.com/edenfunf/reelmimic>.

The a2swe implementation uses exact sRGB/D65 conversion, deterministic color
quantization, bounded midpoint sampling, and a separate descriptive comparison.
It does not include ReelMimic's production engines or third-party bundled skills.

## ReelMimic MIT license

Copyright (c) 2026 ReelMimic contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
