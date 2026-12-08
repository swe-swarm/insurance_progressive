"""Original quiet felt-key cue. All waveforms and reflections are synthesized; no samples."""
from array import array
from math import cos, exp, pi, sin
from pathlib import Path
import wave


def write_score(dest: Path, seconds: float):
    rate = 24000
    size = round(seconds * rate)
    left, right = array("f", [0]) * size, array("f", [0]) * size
    # The high note enters only once the uncertainty is resolved.
    events = [
        (0.08, 50, .58), (.63, 57, .42), (2.15, 64, .38),
        (9.21, 53, .39), (10.71, 60, .37), (16.28, 62, .33),
        (21.42, 50, .44), (23.85, 57, .33), (27.62, 64, .39),
        (33.86, 55, .52), (34.46, 62, .35), (38.30, 59, .36),
        (44.12, 48, .40), (44.70, 55, .27), (47.32, 58, .34),
        (50.88, 53, .31), (55.62, 50, .45), (58.90, 57, .28),
        (64.41, 60, .35), (67.52, 55, .52), (68.90, 62, .38),
        (72.56, 64, .38), (76.48, 50, .54), (77.39, 57, .41),
        (79.13, 64, .42), (81.14, 66, .43), (83.05, 62, .56),
    ]
    for idx, (start, midi, strength) in enumerate(events):
        hz = 440 * 2 ** ((midi - 69) / 12)
        pos = round(start * rate)
        count = min(size - pos, rate * 6)
        pan = .41 + .12 * sin(idx * 1.61)
        for k in range(count):
            t = k / rate
            phase = 2 * pi * hz * t
            att = 1 - exp(-100 * t)
            fundamental = (.72 * sin(phase) + .25 * sin(phase * 1.0018)) * exp(-1.14 * t)
            color = .35 * sin(2.0015 * phase) * exp(-2.0*t) + .12 * sin(3.003 * phase) * exp(-3.4*t)
            sample = .070 * strength * att * (fundamental + color)
            left[pos+k] += sample * cos(pan * pi / 2)
            right[pos+k] += sample * sin(pan * pi / 2)
    pcm = array("h")
    for i in range(size):
        env = max(0, min(1, (size-i)/(rate*.8)))
        a, b = left[i], right[i]
        if i > 2928:
            a += .21 * right[i-2928] + .10 * left[i-1013]
            b += .20 * left[i-2519] + .11 * right[i-1627]
        pcm.extend((round(a*32767*env), round(b*32767*env)))
    with wave.open(str(dest), "wb") as w:
        w.setparams((2,2,rate,0,"NONE","not compressed"))
        w.writeframes(pcm.tobytes())
