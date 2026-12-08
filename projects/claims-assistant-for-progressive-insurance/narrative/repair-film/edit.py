"""Sound negative, edit decision list, captions and distribution metadata."""
import hashlib
import json
import math
from pathlib import Path
import wave

import numpy as np

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
ROOT = PROJECT.parents[1]
WORK = ROOT / ".a2swe" / "claims-repair-film"
VOICE = ROOT / ".a2swe" / "claims-studio-review" / "classic-recovery"
OUT = PROJECT / "review" / "candidates" / "claims-screenings" / "repair"
FPS, RATE = 24, 48000

# Source in/out fall in measured silence. Subtitle boundaries follow the recorded
# pauses/phrases, not a uniform division of the edited timeline.
EDL = [
    ("wake", .47, 4.91, .70, [(0.66, "Before Jordan has taken a sip of coffee,\nthere's a message from Maya.")]),
    ("damage", 4.99, 7.42, .12, [(5.21, "She's reported damage to her car.")]),
    ("question", 7.51, 11.24, .14, [(7.75, "Does she need to call the shop,\nor will someone do that for her?")]),
    ("call", 48.42, 53.52, .43, [(48.56, "Jordan calls Maya, introduces himself"), (51.55, "and checks which shop she meant.")]),
    ("missing", 62.08, 65.07, .13, [(62.22, "It's the shop's inspection sheet that's missing.")]),
    ("sheet", 69.78, 72.11, .16, [(70.00, "Jordan calls the shop for the sheet.")]),
    ("choice", 91.64, 94.84, .19, [(91.78, "Maya wants the car repaired at her own shop.")]),
    ("first", 95.93, 99.15, .37, [(96.12, "The first estimate is four thousand\ntwo hundred dollars.")]),
    ("hold", 99.16, 104.76, .06, [(99.29, "A Power Automate approval could hold that version"), (102.24, "until Jordan has checked the work it covers.")]),
    ("authorize", 104.77, 107.85, .07, [(104.91, "He authorizes it and schedules repairs.")]),
    ("bend", 117.30, 119.81, .70, [(117.54, "Later the shop finds a bent bracket.")]),
    ("extra", 119.87, 125.24, .20, [(120.11, "That adds nine hundred dollars,"), (122.13, "bringing the second estimate\nto five thousand one hundred.")]),
    ("compare", 125.25, 131.08, .16, [(125.42, "A small app on Copilot Managed Runtime"), (128.32, "could put the changed line beside the original.")]),
    ("cant", 131.10, 133.12, .08, [(131.23, "It can't sign for Jordan.")]),
    ("sign", 133.18, 137.64, .15, [(133.45, "He checks the shop's sheet"), (135.03, "and approves the second version separately.")]),
    ("finish", 143.71, 151.95, .61, [(143.92, "When the shop confirms the work is finished,"), (146.43, "Jordan matches each receipt to its estimate,"), (149.46, "updates Maya and closes the file.")]),
    ("keys", 152.00, 155.83, .12, [(152.21, "She knows who spoke to the shop\nand why the amount changed.")]),
]

def schedule():
    cuts, beat = [], 0
    for name, a, b, space, cc in EDL:
        start = beat + round(FPS * space)
        end = start + round(FPS * (b-a))
        cuts.append((name, beat, start, end, a, b, cc))
        beat = end
    return cuts, beat + 38

def stamp(s):
    ms = round(s * 1000)
    return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}"

def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

def make():
    OUT.mkdir(parents=True, exist_ok=True)
    WORK.mkdir(parents=True, exist_ok=True)
    meta = json.loads((VOICE / "narration-metadata.json").read_text())
    assert hashlib.sha256((VOICE / "audio.wav").read_bytes()).hexdigest() == meta["audioSha256"]
    canonical = " ".join((VOICE.parent / "canonical" / "spoken-transcript.txt").read_text().split())
    timeline = json.loads((VOICE / "timeline.json").read_text(encoding="utf-8-sig"))
    content = json.loads((VOICE / "content.json").read_text(encoding="utf-8-sig"))
    assert " ".join(x["narration"] for x in timeline["scenes"]) == canonical
    assert content["language"] == "en"
    with wave.open(str(VOICE / "audio.wav"), "rb") as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (RATE, 2, 2)
        raw = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, 2)
    cuts, frames = schedule()
    audio = np.zeros((frames * (RATE//FPS), 2), np.float32)
    captions, lines = ["WEBVTT", ""], []
    for name, beat, start, end, a, b, cc in cuts:
        clip = raw[round(a*RATE):round(b*RATE)].astype(np.float32)/32768
        n = min(len(clip), (end-start)*(RATE//FPS))
        clip = clip[:n]
        r = int(.012 * RATE)
        clip[:r] *= np.linspace(0,1,r)[:,None]
        clip[-r:] *= np.linspace(1,0,r)[:,None]
        audio[start*(RATE//FPS):start*(RATE//FPS)+n] += clip
        sentence = " ".join(" ".join(text.split()) for _, text in cc)
        assert sentence in canonical, sentence
        lines.append(sentence)
        for i, (at, text) in enumerate(cc):
            dur = (cc[i+1][0] if i+1 < len(cc) else b-.055) - at
            s = start/FPS + at - a
            captions += [f"{stamp(s)} --> {stamp(s+dur)}", text, ""]
    times = {name:beat/FPS for name,beat,*_ in cuts}
    rng = np.random.default_rng(416)
    total = len(audio)
    t = np.arange(total)/RATE
    # Designed room, not sampled ambience. Stereo low-level motor and air.
    for side in (0, 1):
        knots = np.arange(0,total+180,180)
        air = np.interp(np.arange(total), knots, rng.standard_normal(len(knots)))
        bed = .0021 * air + .0017*np.sin(2*math.pi*59.9*t + side*.3) + .0008*np.sin(2*math.pi*119.8*t)
        audio[:,side] += bed
    def foley(at, length, kind, amp, pan=.0):
        n = int(length*RATE)
        tt = np.arange(n)/RATE
        noise = rng.standard_normal(n)
        if kind == "metal":
            snd = sum(np.exp(-tt*d)*np.sin(2*np.pi*f*tt)/q for f,d,q in [(1050,15,2),(2560,25,3),(3660,39,4),(630,13,3)])
            snd += .15*noise*np.exp(-tt*110)
        elif kind == "paper":
            snd = .22*np.diff(noise, prepend=0)*np.sin(np.pi*tt/length)**2*(.65+.35*np.sin(2*np.pi*tt*23.4))
        else:
            snd = (np.sin(2*np.pi*(95*tt+1.2*(1-np.exp(-70*tt)))) + .22*noise)*np.exp(-tt*28)
        k = round(at*RATE)
        audio[k:k+n] += amp * snd[:,None]*np.array([1-pan,1+pan])
    for name, delay, length, kind, amp, pan in [
        ("wake",.18,.42,"metal",.044,-.25),("missing",.2,.56,"paper",.036,-.3),
        ("first",.17,.39,"paper",.040,.2),("authorize",.42,.24,"thud",.042,.13),
        ("bend",.32,.45,"metal",.082,-.2),("extra",1.35,.45,"metal",.035,.2),
        ("compare",.12,.46,"paper",.046,-.18),("sign",1.98,.5,"paper",.024,.2),
        ("finish",.26,.35,"metal",.060,.2),("keys",.25,.41,"metal",.062,-.2),
        ("keys",.38,.35,"metal",.035,.15),("keys",.67,.28,"thud",.03,-.15)]:
        foley(times[name]+delay,length,kind,amp,pan)
    audio[:9600] *= np.linspace(0,1,9600)[:,None]
    audio[-48000:] *= np.linspace(1,0,48000)[:,None]
    with wave.open(str(WORK / "mix.wav"), "wb") as w:
        w.setparams((2,2,RATE,0,"NONE","not compressed"))
        w.writeframes((np.clip(audio,-.97,.97)*32767).astype("<i2").tobytes())
    (OUT / "captions.vtt").write_text("\n".join(captions).rstrip()+"\n", encoding="utf-8", newline="\n")
    groups = [(0,3),(3,7),(7,10),(10,12),(12,15),(15,17)]
    (OUT / "transcript.txt").write_text("\n\n".join(" ".join(lines[a:b]) for a,b in groups)+"\n",encoding="utf-8")
    ch = [
        ("wake","The scrape","Maya reports damage and asks who will contact the shop."),
        ("call","The inspection sheet","Jordan confirms the shop and calls for the missing inspection sheet."),
        ("first","The first estimate","Jordan reviews the $4,200 scope and schedules the work."),
        ("bend","Behind the bumper","A bent mounting bracket adds $900 to the repair."),
        ("compare","A second signature","The two estimates can be compared, but Jordan makes a separate approval."),
        ("finish","Keys back","Jordan matches receipts to estimates and gives Maya the reason for the change.")
    ]
    write_json(OUT / "chapters.json", [dict(startSeconds=round(times[k],3),title=title,summary=s) for k,title,s in ch])
    write_json(OUT / "sources.json", {
        "title":"The second signature | Claims Assistant",
        "medium":"Original, purpose-built 3D animation; not live-action footage.",
        "picture":{"origin":"Original geometry, surface design, light, lenses, print props, editing and animation authored in the repair-film source. No imported models, photos, footage, or brand logos."},
        "sound":{"narration":"Complete recorded sentences edited from the project-produced Classic narration. Kokoro-82M, am_michael, American English. No impersonation or live recorded speaker.","originalRecordingSeconds":meta["durationSeconds"],"sourceAudioSha256":meta["audioSha256"],"model":"https://huggingface.co/hexgrad/Kokoro-82M","implementation":"https://github.com/hexgrad/kokoro","effects":"Procedurally synthesized shop air, metal contacts, paper and key sounds; no stock audio or music."},
        "context":[{"title":"Progressive: auto claims process","url":"https://www.progressive.com/claims/auto-process/"},{"title":"Progressive: updated estimates during repairs","url":"https://www.progressive.com/claims/faq/repair-estimates/"},{"title":"Microsoft: approval workflows","url":"https://learn.microsoft.com/en-us/power-automate/modern-approvals"},{"title":"Microsoft Ignite Book of News","url":"https://news.microsoft.com/events/ignite/2026/book-of-news"}],
        "scope":"Scenario amounts and paperwork are illustrative. Software-assisted steps are proposed concepts, not evidence of a deployed Progressive system."
    })
    print("Duration:", frames, "frames /", frames/FPS, "seconds\n",times)

if __name__ == "__main__":
    make()
