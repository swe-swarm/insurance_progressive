"""Render the human-story cut with Python 3.11+, curl, FFmpeg and FFprobe."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import sys
import textwrap
import wave

sys.dont_write_bytecode = True
from score import write_score

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
ROOT = PROJECT.parents[1]
CACHE = ROOT / ".a2swe" / "claims-human-film"
OUTPUT = PROJECT / "review" / "candidates" / "claims-screenings" / "human"
EDIT = json.loads((HERE / "edit.json").read_text(encoding="utf8"))
FPS = EDIT["fps"]
RUN = EDIT["acceptedRun"]
PREVIOUS = PROJECT / "review" / "candidates" / "claims-futures-5004f13b" / "character"
LICENSE = "https://www.pexels.com/license/"
MASTER_HASH = "a82e41eec406b83fd17b59bebdf9358f4442736b594a71c13dd8a0c6d7c82aca"
PUBLISHED_HASH = "535af8d0952a7f93a67256dcca342ded83f5fe32dd6ebe5c41418cf6095ad783"
CAPTION_HASH = "c690903ea117460033fbf2d1db2cac5dc4d6af55fa3de3d28215385af60166c2"
TRANSCRIPT_HASH = "fcbb4f9e5814050f92a6351c10c6f0b6e78027c3c61a5030844ba09ff27a6572"
MANIFEST_HASH = "f042d85584ff3711ceab300bf11038f45e3615e66ce79268079485a1e7ab0687"


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def lock(path, expected):
    if not path.is_file() or sha(path) != expected:
        raise ValueError(f"Missing or changed production input: {path.name} (expected {expected})")
    return path


def ff(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-v", "error", "-nostdin", "-y", *map(str,args)], check=True)


def probe(path):
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-show_format",
                                               "-of", "json", str(path)]))


def write_text(path, text):
    path.write_text(text, encoding="utf8", newline="\n")


def write_json(path, obj):
    write_text(path, json.dumps(obj, indent=2, ensure_ascii=False) + "\n")


def fetch_plates():
    assets, credits = {}, []
    for id_, title, slug, author, rendition, digest in json.loads((HERE / "plates.json").read_text(encoding="utf8")):
        filename = f"{id_}-{rendition}.mp4"
        url = f"https://videos.pexels.com/video-files/{id_}/{filename}"
        path = CACHE / "plates" / filename
        if not path.is_file():
            print("Retrieving", filename, flush=True)
            part = path.with_suffix(".part")
            subprocess.run(["curl", "--fail", "--show-error", "--silent", "--location", "--retry", "2",
                            "--max-time", "180", "--output", str(part), url], check=True)
            lock(part, digest).replace(path)
        lock(path, digest)
        v = next(s for s in probe(path)["streams"] if s["codec_type"] == "video")
        if v["height"] < 1080:
            raise ValueError(f"{id_}: not a high-resolution original")
        assets[id_] = (path, v)
        credits.append({"id":id_, "title":title, "type":"licensed live-action footage", "creator":author,
                        "credit":f"{author} / Pexels", "sourceUrl":f"https://www.pexels.com/video/{slug}-{id_}/",
                        "downloadUrl":url, "license":"Pexels License", "licenseUrl":LICENSE,
                        "originalSha256":digest, "originalBytes":path.stat().st_size,
                        "originalWidth":v["width"], "originalHeight":v["height"],
                        "originalDurationSeconds":float(v["duration"]), "originalFrameRate":v["r_frame_rate"]})
    return assets, credits


def build_voice(run_root):
    r = run_root / "renders" / "character" / RUN[:16]
    release = run_root / "release" / "variants" / "character" / RUN
    if (r / "audio" / "narration.wav").is_file():
        manifest = json.loads(lock(release/"manifest.json", MANIFEST_HASH).read_text(encoding="utf8"))
        master = lock(r/"audio"/"narration.wav", MASTER_HASH)
        transcript = lock(r/"speech"/"transcript.txt", TRANSCRIPT_HASH)
        captions = lock(release/"review"/"captions.vtt", CAPTION_HASH)
        performance = json.loads(lock(r/"audio"/"performance-receipt.json",
            "dbbe5c4d8be5e5d4ce17d1359d16231299977b68679910d239c625a6ea450112").read_text(encoding="utf8"))
        for cut in EDIT["voiceCuts"]:
            i = cut["turn"]
            scene = manifest["scenes"][i]
            assert [round(scene[k]*FPS) for k in ("startSeconds","endSeconds")] == cut["sourceFrames"]
            utterance = performance["utterances"][i]
            segments = json.loads((r / utterance["metadata"]).read_text(encoding="utf8"))["segments"]
            assert any(s["text"] == utterance["text"] for s in segments)
        provenance = {"used":"original 48 kHz PCM narration.wav", "sha256":MASTER_HASH}
    else:
        published = lock(PREVIOUS/"character.mp4", PUBLISHED_HASH)
        transcript = lock(PREVIOUS/"speech"/"transcript.txt", TRANSCRIPT_HASH)
        captions = lock(PREVIOUS/"review"/"captions.vtt", CAPTION_HASH)
        master = CACHE / "published-voice.wav"
        ff("-i",published,"-map","0:a:0","-c:a","pcm_s16le","-ac","2","-ar","48000",master)
        provenance = {"used":"same accepted performance, decoded from previous published AAC master", "sha256":PUBLISHED_HASH}

    paragraphs = re.split(r"\n\s*\n",transcript.read_text(encoding="utf8").strip())
    source_cues = []
    for block in re.split(r"\n\s*\n", captions.read_text(encoding="utf8").strip()):
        lines = block.splitlines()
        if not lines or " --> " not in lines[0]:
            continue
        times = []
        for stamp in lines[0].split(" --> "):
            h,m,s = stamp.split(":")
            times.append(round((int(h)*3600 + int(m)*60 + float(s))*FPS))
        source_cues.append((*times, " ".join(lines[1:])))

    def stamp(frame):
        ms = round(frame*1000/FPS)
        return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}"

    pcm = bytearray(EDIT["totalFrames"] * (48000//FPS) * 4)
    output_cues, lines = ["WEBVTT"], []
    previous_end = 0
    with wave.open(str(master),"rb") as rd:
        assert (rd.getframerate(),rd.getnchannels(),rd.getsampwidth()) == (48000,2,2)
        for cut in EDIT["voiceCuts"]:
            a,b = cut["sourceFrames"]
            t, who = cut["at"], cut["speaker"]
            assert t >= previous_end and t+(b-a) <= EDIT["totalFrames"]
            previous_end = t + b-a
            rd.setpos(a * 1600)
            segment = rd.readframes((b-a)*1600)
            assert len(segment) == (b-a)*6400
            pcm[t*6400:t*6400+len(segment)] = segment
            cues = [(s,e,words) for s,e,words in source_cues if a<=s<e<=b]
            text = paragraphs[cut["turn"]]
            assert " ".join(w for _,_,w in cues) == text
            lines.append(f"{who}: {text}")
            for j,(s,e,words) in enumerate(cues):
                words = (who+": " if j == 0 else "") + words
                output_cues.append(stamp(t+s-a)+" --> "+stamp(t+e-a)+"\n" + "\n".join(textwrap.wrap(words,43)))
    voice = CACHE/"voice-edit.wav"
    with wave.open(str(voice),"wb") as w:
        w.setparams((2,2,48000,0,"NONE","not compressed"))
        w.writeframes(pcm)
    return voice, provenance, "\n\n".join(output_cues)+"\n", "\n\n".join(lines)+"\n"


# Slightly different white points at the apartment, desk and repair bay. Skin remains natural.
LOOKS = {
    "home": "eq=contrast=1.045:saturation=0.96:gamma=1.035,colorbalance=rm=.018:gm=.003:bm=-.012",
    "desk": "eq=contrast=1.035:saturation=0.92:gamma=1.025,colorbalance=bs=.009:rm=.005",
    "bay": "eq=contrast=1.045:saturation=0.87:gamma=1.035,colorbalance=bs=.013:rm=.006",
    "paper": "eq=contrast=1.025:saturation=0.89:gamma=1.02,colorbalance=rm=.008:bm=-.006",
    "street": "eq=contrast=1.035:saturation=0.92:gamma=1.015,colorbalance=rm=.013:bm=-.005",
    "end": "eq=contrast=1.025:saturation=1.015:gamma=1.025,colorbalance=rm=.016:bm=-.013",
}


def cut_picture(assets, cache):
    parts, uses, start = [], [], 0
    for n, shot in enumerate(EDIT["shots"]):
        path, v = assets[shot["source"]]
        x,y,w,h = shot["crop"]
        count = shot["end"]-start
        assert count > 0 and shot["in"]+count/FPS < float(v["duration"])
        assert x+w<=v["width"] and y+h<=v["height"] and w*9 == h*16 and w>=1920
        vf = f"crop={w}:{h}:{x}:{y},scale=1920:1080:flags=lanczos:out_color_matrix=bt709,setsar=1,fps={FPS},{LOOKS[shot['look']]}"
        if shot.get("note") == "shop-contact":
            # Keep the writing hand in view; the note bridges Maya's call to the shop visit.
            vf += (",drawbox=x=72:y=104:w=798:h=308:color=black@0.18:t=fill"
                   ",drawbox=x=66:y=96:w=798:h=308:color=0xF5F0DC:t=fill"
                   ",drawtext=font='Segoe UI':text='CALLBACK NOTE     /     JORDAN':x=98:y=124:fontsize=28:fontcolor=0x586054"
                   ",drawtext=font='Georgia':text='Repair shop contacted.':x=98:y=179:fontsize=58:fontcolor=0x24352F"
                   ",drawtext=font='Segoe UI':text='Service desk number confirmed':x=98:y=267:fontsize=37:fontcolor=0x34483F"
                   ",drawtext=font='Segoe UI':text='First repair appointment scheduled':x=98:y=322:fontsize=37:fontcolor=0x34483F")
        if shot["end"] == EDIT["totalFrames"]:
            vf += f",fade=t=out:st={(count-18)/FPS:.6f}:d=0.6"
        enc = ["-vf",vf,"-an","-frames:v",count,"-c:v","libx264","-preset","fast","-crf","19",
               "-threads","4","-pix_fmt","yuv420p","-profile:v","high","-level","4.1","-g","60",
               "-color_range","tv","-colorspace","bt709","-color_primaries","bt709","-color_trc","bt709",
               "-video_track_timescale","90000","-map_metadata","-1"]
        key = hashlib.sha256(json.dumps([shot,count,enc,path.name]).encode()).hexdigest()[:16]
        dest = cache/f"{n:02}-{key}.mp4"
        if not dest.is_file() or int(probe(dest)["streams"][0]["nb_frames"]) != count:
            print(f"Encoding shot {n+1} / {len(EDIT['shots'])}: {shot['intent']}", flush=True)
            part = dest.with_suffix(".building.mp4")
            ff("-threads","3","-ss",shot["in"],"-i",path,"-map","0:v:0",*enc,part)
            assert int(probe(part)["streams"][0]["nb_frames"]) == count
            part.replace(dest)
        parts.append(dest)
        uses.append({"startFrame":start, "endFrameExclusive":shot["end"], "sourceId":shot["source"],
                     "sourceStartSeconds":shot["in"], "framing":shot["crop"], "purpose":shot["intent"]})
        start=shot["end"]
    assert start==EDIT["totalFrames"] and set(assets) == {u["sourceId"] for u in uses}
    # Relative paths (not Windows drive URLs) and explicit rational durations avoid concat rounding drift.
    cut_list = cache/"picture.ffconcat"
    write_text(cut_list,"ffconcat version 1.0\n"+"".join(
        f"file '{p.name}'\nduration {(u['endFrameExclusive']-u['startFrame'])/FPS:.9f}\n" for p,u in zip(parts,uses)))
    return cut_list, uses


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-root",type=Path,default=ROOT/".a2swe"/"claims-studio-review")
    args = parser.parse_args()
    (CACHE/"plates").mkdir(parents=True,exist_ok=True)
    cache = CACHE/"shots"
    cache.mkdir(exist_ok=True)
    OUTPUT.mkdir(parents=True,exist_ok=True)
    voice, voice_meta, captions, transcript = build_voice(args.run_root)
    assets, credits = fetch_plates()
    cut_list, uses = cut_picture(assets, cache)
    score = CACHE/"score.wav"
    write_score(score, EDIT["totalFrames"]/FPS)
    master = CACHE/"human-master.mp4"
    ff("-f","concat","-safe","0","-i",cut_list,"-i",voice,"-i",score,
       "-filter_complex","[1:a][2:a]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.93:level=0:latency=1[a]",
       "-map","0:v:0","-map","[a]","-c:v","copy","-c:a","aac","-b:a","192k","-ar","48000",
       "-movflags","+faststart","-map_metadata","-1","-metadata",f"title={EDIT['title']}",
       "-metadata","comment=Performed dialogue and licensed stock cinematography. Not a customer testimonial.",master)
    verify = probe(master)
    vs, au = verify["streams"]
    assert (vs["codec_name"],vs["width"],vs["height"],int(vs["nb_frames"])) == ("h264",1920,1080,EDIT["totalFrames"])
    assert au["codec_name"]=="aac" and au["sample_rate"]=="48000" and au["channels"]==2
    assert abs(float(vs["duration"])-EDIT["totalFrames"]/FPS)<.04
    assert abs(float(au["duration"])-float(vs["duration"]))<.04
    shutil.copyfile(master, OUTPUT/"film.mp4")
    ff("-ss",EDIT["posterFrame"]/FPS,"-i",master,"-frames:v","1","-q:v","2",OUTPUT/"poster.jpg")
    write_text(OUTPUT/"captions.vtt",captions)
    write_text(OUTPUT/"transcript.txt",transcript)
    write_json(OUTPUT/"chapters.json",[
        {"startSeconds":round(c["frame"]/FPS,3),"title":c["title"],"summary":c["summary"]} for c in EDIT["chapters"]])
    write_json(OUTPUT/"sources.json",{
        "title":EDIT["title"],"fps":FPS,"totalFrames":EDIT["totalFrames"],"sources":credits,
        "usage":"An independently edited dramatization using stock models and performed voices, not a testimonial. "
                "No one shown is identified as an actual claimant, employee, endorser, or member of a particular shop. "
                "The imagery does not document the case or a specific bracket. The amounts are scenario details, not coverage guidance.",
        "licenseVerification":["https://www.pexels.com/license/",
            "https://help.pexels.com/hc/en-us/articles/360042295174-What-is-the-license-of-the-photos-and-videos-on-Pexels",
            "https://help.pexels.com/hc/en-us/articles/360042295214-Can-I-use-the-photos-and-videos-for-a-commercial-project"],
        "rightsChecked":"2026-12-05","pictureEdit":uses,
        "dialogue":{"variant":"character","acceptedRun":RUN,"manifestSha256":MANIFEST_HASH,**voice_meta,
                    "transcriptSha256":TRANSCRIPT_HASH,"acceptedCaptionsSha256":CAPTION_HASH,
                    "sourceVoices":{"Maya":"af_sarah / kokoro_onnx","Jordan":"am_eric / kokoro_onnx"},
                    "edits":EDIT["voiceCuts"]},
        "music":{"credit":"Original procedural felt-key score for this edit","source":"narrative/human-film/score.py",
                 "thirdPartyRecordings":False},
        "reproduce":"From the repository root: python projects\\claims-assistant-for-progressive-insurance\\narrative\\human-film\\render.py"
    })
    print(f"{EDIT['title']}: {EDIT['totalFrames']/FPS:.3f} s; master SHA-256 {sha(master)}",flush=True)


if __name__=="__main__":
    main()
