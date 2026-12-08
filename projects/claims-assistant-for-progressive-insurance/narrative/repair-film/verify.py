"""Decode, measure and extract a review contact sheet from the delivered multiplex."""
import json
import re
import subprocess as sp
import wave

import numpy as np
from PIL import Image, ImageDraw

from edit import OUT, WORK, VOICE, FPS, RATE, schedule, write_json
from render import SHOTS

film=OUT/"film.mp4"
def run(args):
    return sp.check_output(args)
def decoded(*args):
    return run(["ffmpeg","-v","error","-i",str(film),*args])
def seconds(value):
    h,m,s=value.split(":");return int(h)*3600+int(m)*60+float(s)
def verify():
    cuts,total=schedule()
    info=json.loads(run(["ffprobe","-v","error","-show_format","-show_streams","-of","json",str(film)]))
    video,audio=info["streams"]
    assert (video["codec_name"],video["width"],video["height"],video["pix_fmt"],video["r_frame_rate"],int(video["nb_frames"]))==("h264",1920,1080,"yuv420p","24/1",total)
    assert (audio["codec_name"],audio["channels"],int(audio["sample_rate"]))==("aac",2,RATE)
    assert abs(float(audio["duration"])-total/FPS)<.025
    assert abs(float(video["duration"])-total/FPS)<.002
    assert Image.open(OUT/"poster.jpg").size==(1920,1080)
    transcript=(OUT/"transcript.txt").read_text(encoding="utf-8")
    vtt=(OUT/"captions.vtt").read_text(encoding="utf-8").strip().split("\n\n")
    assert vtt[0]=="WEBVTT"
    words=[];prev=0
    for cue in vtt[1:]:
        times,*lines=cue.splitlines()
        a,b=map(seconds,times.split(" --> "));assert prev<=a<b<=total/FPS
        words.extend(" ".join(lines).split());prev=b
    assert words==transcript.split()
    chapters=json.loads((OUT/"chapters.json").read_text(encoding="utf-8"))
    at=[c["startSeconds"] for c in chapters]
    assert 5<=len(at)<=8 and at[0]==0 and sorted(set(at))==at and at[-1]<total/FPS
    assert not re.search(r"(?<![A-Za-z])[A-Za-z]:[\\/]|file://",(OUT/"sources.json").read_text())
    # Compare each decoded voiced interval against its real source WAV at the edit
    # offsets. This also catches an AAC priming/mux error or an accidental remix.
    decoded_audio=np.frombuffer(decoded("-map","0:a:0","-f","f32le","-acodec","pcm_f32le","-"),"<f4").reshape(-1,2)
    with wave.open(str(VOICE/"audio.wav"),"rb") as w:
        source=np.frombuffer(w.readframes(w.getnframes()),"<i2").reshape(-1,2)
    cor=[]
    for name,_,start,end,a,b,cc in cuts:
        begin=round((cc[0][0]-a+.025)*RATE);length=min((end-start)*2000,round((b-a)*RATE))-begin-2000
        x=source[round(a*RATE)+begin:round(a*RATE)+begin+length:12,0].astype(np.float64)
        y=decoded_audio[start*2000+begin:start*2000+begin+length:12,0].astype(np.float64)
        corr=float(np.corrcoef(x,y)[0,1]);assert corr>.98,(name,corr)
        cor.append(corr)
    # A second pass decodes every encoded frame, not the GL preview buffers.
    small=96*54
    luma=np.frombuffer(decoded("-map","0:v:0","-vf","scale=96:54,format=gray","-f","rawvideo","-"),np.uint8).reshape(-1,small)
    assert len(luma)==total
    mean=luma.mean(axis=1);assert np.min(mean[:total-17])>18 and mean[-1]<15
    delta=np.abs(np.diff(luma.astype("int16"),axis=0)).mean(axis=1)
    frames=[(a+(SHOTS[i+1][0] if i+1<len(SHOTS) else total))//2 for i,(a,*_) in enumerate(SHOTS)]
    sel="+".join(f"eq(n\\,{n})" for n in frames)
    data=decoded("-map","0:v:0","-vf",f"select={sel},scale=480:270","-fps_mode","vfr","-pix_fmt","rgb24","-f","rawvideo","-")
    grid=Image.new("RGB",(480*4,295*((len(frames)+3)//4)),(20,25,27));d=ImageDraw.Draw(grid)
    for i,frame in enumerate(frames):
        stride=480*270*3;p=(i%4*480,i//4*295)
        im=Image.frombytes("RGB",(480,270),data[i*stride:(i+1)*stride])
        grid.paste(im,p);d.text((p[0]+7,p[1]+275),f"{frame/FPS:.2f} s   |   {SHOTS[i][2]}",fill="white")
        start=SHOTS[i][0]; stop=(SHOTS[i+1][0] if i+1<len(SHOTS) else total-18)
        assert np.abs(luma[start+2].astype(float)-luma[stop-3]).mean()>1.2,SHOTS[i][2]
    grid.save(WORK/"decoded-contact.jpg",quality=93)
    result={"seconds":total/FPS,"encodedFramesDecoded":len(luma),"dimensions":[1920,1080],"video":video["codec_name"],"sampleRate":audio["sample_rate"],"sound":audio["codec_name"],"independentLensSetups":len(SHOTS),"captionCues":len(vtt)-1,"chapterMarkers":len(at),"minimumSourceSentenceCorrelation":min(cor),"minFrameMeanBeforeFade":float(min(mean[:-17])),"medianFrameDifference":float(np.median(delta)),"audioPeakDbfs":float(20*np.log10(np.max(np.abs(decoded_audio))))}
    write_json(WORK/"verification.json",result);print(json.dumps(result,indent=2))

if __name__=="__main__":
    verify()
