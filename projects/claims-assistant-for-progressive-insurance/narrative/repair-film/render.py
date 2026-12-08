"""Render the native frames, multiplex the conformed recording, extract the actual poster."""
import argparse
import math
import subprocess as sp
from functools import lru_cache

import numpy as np
from PIL import Image, ImageDraw

from edit import HERE, WORK, OUT, FPS, make, schedule
from geometry import translate,rot
from lens import Lens
from motor import car,parts
from bench import desk,inkpoint
from printroom import materials

def pose(eye,subject,fov,iris=75):
    return (eye,subject,fov,iris)

# Distinct lens setups, in narrative seconds. Short inserts punctuate the two estimates.
# The first frame is the damaged car, not a title card.
SHOTS=[
    (0,"car","Front corner",pose((-6.50,-7.12,3.33),(-2.16,-.75,2.03),34,115),pose((-5.30,-6.24,2.94),(-2.57,-1.10,2.03),33,112)),
    (5.167,"car","Paint transfer",pose((-3.02,-3.75,2.00),(-2.76,-1.47,1.87),29,48),pose((-2.54,-3.56,1.99),(-2.54,-1.55,1.87),29,48)),
    (7.708,"dispatch","Message on the service counter",pose((3.04,-4.54,3.78),(.62,-.46,.24),37,142),pose((2.76,-4.04,3.52),(.80,-.56,.22),36,126)),
    (11.583,"dispatch","The return call",pose((-3.48,-3.28,1.89),(-1.04,.52,.54),31,112),pose((-2.72,-3.18,1.63),(-1.15,.59,.57),32,114)),
    (17.083,"dispatch","Missing sheet notation",pose((1.78,-2.38,2.97),(1.30,-.94,.13),36,72),pose((1.52,-2.08,2.83),(1.27,-1.01,.13),33,72)),
    (20.208,"intake","Inspection record",pose((-.87,-2.31,4.21),(-.31,.43,.22),39,96),pose((-.73,-1.92,4.08),(-.2,.48,.23),37,96)),
    (22.708,"car","Maya's shop",pose((-9.48,-5.12,3.09),(-3.13,.69,2.03),36,133),pose((-8.81,-4.91,2.82),(-3.27,.77,1.91),35,133)),
    (26.125,"estimate","The first amount",pose((.35,-2.70,3.55),(.18,-.83,.205),37,98),pose((.24,-2.30,3.29),(.26,-.95,.205),36,98)),
    (29.708,"estimate","Checking the scope",pose((-1.33,-2.78,3.05),(-.16,.60,.204),35,85),pose((-.94,-2.47,2.91),(-.07,.50,.204),35,80)),
    (33.20,"intake","Condition drawing insert",pose((.97,-1.82,2.54),(-.12,-.1,.22),34,65),pose((.64,-1.68,2.41),(-.30,-.18,.22),34,65)),
    (35.333,"released","Original authorization",pose((-.80,-3.14,2.37),(-.40,-1.51,.206),34,68),pose((-.65,-2.94,2.25),(-.47,-1.52,.206),34,70)),
    (38.50,"old","A bend in the blank",pose((-3.52,-3.65,1.45),(.07,.26,.49),31,118),pose((-2.75,-3.30,1.33),(.08,.23,.47),29,114)),
    (41.708,"old","Bolt, washer, distorted flange",pose((2.97,-3.28,1.89),(.84,-.27,.39),29,98),pose((2.55,-2.83,1.67),(.78,-.25,.39),30,86)),
    (44.46,"compare","Supplement amount",pose((1.74,-2.56,3.23),(1.64,-.82,.32),35,82),pose((1.56,-2.39,3.08),(1.60,-.73,.32),34,79)),
    (47.292,"compare","Bracket charge and revised total",pose((1.21,-1.62,3.54),(1.32,-.57,.31),28,44),pose((1.36,-1.49,3.39),(1.34,-.60,.31),28,43)),
    (51.12,"compare","Changed line insert",pose((.60,-2.00,2.61),(1.40,-.54,.32),31,73),pose((.84,-1.81,2.50),(1.43,-.53,.32),30,73)),
    (53.292,"approval","The blank line",pose((-.71,-2.91,2.15),(-.68,-1.56,.205),35,64),pose((-.51,-2.70,2.08),(-.70,-1.55,.205),35,64)),
    (55.375,"approval","Jordan signs again",pose((.49,-3.21,1.76),(-.71,-1.55,.22),33,72),pose((.31,-2.87,1.71),(-.71,-1.52,.22),33,71)),
    (60,"clean","Replacement and fastening",pose((2.31,-3.24,2.07),(.44,.18,.71),31,96),pose((1.93,-2.92,1.81),(.51,.23,.72),31,98)),
    (62.68,"fixed","Restored front corner",pose((-6.25,-6.34,2.58),(-2.32,-.68,2.0),34,128),pose((-5.98,-5.50,2.72),(-2.45,-.85,2.11),33,122)),
    (65.77,"handoff","Release copy",pose((-1.91,-2.61,3.29),(-1.06,.14,.18),33,83),pose((-1.57,-2.35,3.18),(-.94,.06,.18),33,82)),
    (68.875,"handoff","Keys back",pose((2.48,-3.36,2.75),(.63,-.25,.23),31,97),pose((1.65,-3.04,2.56),(.49,-.22,.23),33,92)),
]
def shot_frame(sec):return round(sec*FPS)
SHOTS=[(shot_frame(t),*rest) for t,*rest in SHOTS]
def smooth(x):x=np.clip(x,0,1);return x*x*(3-2*x)
def mix(a,b,u):return np.asarray(a)*(1-u)+np.asarray(b)*u

@lru_cache(maxsize=3)
def scene(name):
    if name in ("car","fixed"):return car(name=="car")
    if name in ("old","clean"):return parts(name=="clean")
    return desk(name)

def sample(n,i,total):
    a,kind,name,p,q=SHOTS[i]
    b=SHOTS[i+1][0] if i+1<len(SHOTS) else total
    t=n/FPS;u=(n-a)/(b-a);u=.24*u+.76*smooth(u)
    eye=mix(p[0],q[0],u); target=mix(p[1],q[1],u)
    # Slight curved track, rather than a flat zoom about a single vanishing point.
    eye[0]+=.046*np.sin(u*np.pi);eye[2]+=.028*np.sin(u*np.pi)
    fov=float(mix(p[2],q[2],u));iris=float(mix(p[3],q[3],u))
    sign=1; actors={};warm=.59 if kind not in ("car","old") else .30
    if kind=="fixed" or kind=="handoff":warm=.83
    if kind=="dispatch":
        actors["handset"]=translate(0,0,-.024)
    if kind=="clean":
        z=1.-smooth((t-60.03)/1.78)
        x=-.15+1.30*np.cos(np.radians(9));y=.19+1.30*np.sin(np.radians(9))
        actors["bolt"]=translate(0,0,.27*z)@translate(x,y,0)@rot("z",-230*z)@translate(-x,-y,0)
    if kind=="approval":
        sign=float(smooth((t-56.48)/2.46))
        (xx,yy),lift=inkpoint(sign)
        raised=(1-smooth((t-55.55)/.87))*.45+smooth((t-58.98)/.78)*.39+lift
        actors["pen"]=translate(xx+.22*raised,yy,.208+raised)
        if t<55.375:actors["pen"]=translate(1.9,.13,.82)@rot("y",34)
    if kind=="handoff":
        # Key ring carried into the release shot and settled on the jacket.
        if t>=68.875:
            drop=1-smooth((t-68.875)/.74)
            pivot=np.array((.48,-.17,.19))
            actors["keyring"]=translate(.15*drop,.36*drop,.50*drop)@translate(*pivot)@rot("z",-18*drop)@rot("x",11*drop)@translate(*-pivot)
        else:
            actors["keyring"]=translate(3.2,0,0)
    fade=1.-smooth((t-(total/FPS-.66))/.66) if n>total-17 else 1.
    return (eye,target,fov,None,iris),actors,sign,warm,float(fade)
def index(n):
    return max(i for i,(a,*_) in enumerate(SHOTS) if a<=n)

def run(preview=False,limit=None):
    WORK.mkdir(parents=True,exist_ok=True);OUT.mkdir(parents=True,exist_ok=True)
    total=schedule()[1]
    w,h=(800,450) if preview else (1920,1080)
    lens=Lens(w,h,materials());prev=None
    if preview:
        frames=[(a+(SHOTS[i+1][0] if i+1<len(SHOTS) else total))//2 for i,(a,*_) in enumerate(SHOTS)]
        grid=Image.new("RGB",(4*400,math.ceil(len(frames)/4)*249),(25,31,32));draw=ImageDraw.Draw(grid)
    else:
        make()
        frames=range(total) if limit is None else range(limit)
        file=WORK/("native.mp4" if limit is None else "test.mp4")
        proc=sp.Popen(["ffmpeg","-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgb24","-s",f"{w}x{h}","-r",str(FPS),"-i","-","-vf","vflip,scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p","-an","-c:v","libx264","-threads","6","-preset","veryfast","-crf","17","-g","48","-color_primaries","bt709","-color_trc","bt709","-colorspace","bt709","-movflags","+faststart",str(file)],stdin=sp.PIPE)
    try:
        for k,n in enumerate(frames):
            i=index(n);_,kind,name,*_=SHOTS[i]
            if kind!=prev:lens.load(scene(kind));prev=kind
            if n==SHOTS[i][0] or preview:print(f"{n/FPS:6.2f}  {name}",flush=True)
            cam,actors,sign,warm,fade=sample(n,i,total)
            data=lens.frame(cam,n,actors,sign,warm,fade)
            if preview:
                im=Image.frombytes("RGB",(w,h),data).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
                im.save(WORK/f"view-{i:02d}.jpg",quality=91)
                p=(k%4*400,k//4*249);grid.paste(im.resize((400,225),Image.Resampling.LANCZOS),p)
                draw.text((p[0]+8,p[1]+229),f"{n/FPS:05.1f}    {name}",fill="white")
            else:proc.stdin.write(data)
    finally:
        if not preview:proc.stdin.close()
    if preview:
        grid.save(WORK/"opticals.jpg",quality=93);return
    if proc.wait():raise RuntimeError("picture encoder failed")
    if limit is not None:return
    sp.run(["ffmpeg","-loglevel","error","-y","-i",str(file),"-i",str(WORK/"mix.wav"),"-map","0:v:0","-map","1:a:0","-c:v","copy","-c:a","aac","-b:a","256k","-ar","48000","-metadata","title=The second signature | Claims Assistant","-movflags","+faststart",str(OUT/"film.mp4")],check=True)
    sp.run(["ffmpeg","-loglevel","error","-y","-ss","39.90","-i",str(OUT/"film.mp4"),"-frames:v","1","-q:v","2",str(OUT/"poster.jpg")],check=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--preview",action="store_true");p.add_argument("--limit",type=int)
    args=p.parse_args();run(args.preview,args.limit)
