"""Paper, correspondence, pen, parts ticket, receiver and key handoff props."""
import math
import numpy as np
from shapely import affinity
from shapely.geometry import Polygon, Point, box as rect

from geometry import *
from motor import workbench,panel,washer,cylinder,stripe

BOARD=mat("805737",.68,0,4)
PULP=mat("d0c5a9",.88,0,5)
KRAFT=mat("be9864",.86,0,5)
OXIDE=mat("975f40",.68,.12,6)
PEN=mat("264944",.28,.52,3)
W,H=3.36,4.48
# Ballpoint tracing in millimetre-scale world coordinates, including a separate
# return stroke. The moving point and the visible ink share one arc-length clock.
SIGN=np.array([(.01,.77),(.18,.16),(.25,.08),(.21,.43),(.12,.87),(.08,.88),(.09,.79),(.33,.40),(.32,.65),(.40,.45),(.43,.48),(.38,.70),(.48,.48),(.5,.5),(.48,.66),(.63,.25),(.53,.65),(.64,.46),(.64,.62),(.69,.47),(.68,.62),(.77,.44),(.75,.61),(.91,.48),(.97,.40),(.24,.84),(.92,.60)])
SIGN=SIGN*[.96,-.31]+[-1.346,-1.448]
LENGTH=np.r_[0,np.cumsum(np.linalg.norm(np.diff(SIGN,axis=0),axis=1))]
LENGTH/=LENGTH[-1]
def inkpoint(t):
    i=min(len(SIGN)-2,max(0,np.searchsorted(LENGTH,t,side="right")-1))
    u=(t-LENGTH[i])/(LENGTH[i+1]-LENGTH[i]);xy=SIGN[i]*(1-u)+SIGN[i+1]*u
    return xy,.051*np.sin(np.pi*u) if i==24 else 0
def ink(s):
    for i,(p,q) in enumerate(zip(SIGN,SIGN[1:])):
        if i==24:continue
        v=unit(q-p);r=np.array([-v[1],v[0]])*(.0045+.0012*np.sin(i))
        cx=np.array([p-r,q-r,q+r,p-r,q+r,p+r]);v0,v1=LENGTH[i:i+2]
        uv=[(v0,.5),(v1,.5),(v1,.5),(v0,.5),(v1,.5),(v0,.5)]
        s.mesh(np.column_stack((cx,np.full(6,.206))),np.tile((0,0,1),(6,1)),uv,mat("275160",.86,0,11))
def paper(s,texture,w=W,h=H,warp=.017):
    # Tiny non-planarity catches the raking source along the folded-stock edges.
    X,Y=np.meshgrid(np.linspace(-w/2,w/2,28),np.linspace(-h/2,h/2,28))
    Z=warp*((X/(w/2))**4*(.3+.7*(Y/h+.5)**4)+.33*np.sin(2*X+1.7*Y))
    s.grid(np.stack((X,Y,Z),-1),PAPER,texture)
    for k in (0,-1):
        s.tube(np.stack((X[k],Y[k],Z[k]-.003),-1),.006,PULP,6)
    for k in (0,-1):
        s.tube(np.stack((X[:,k],Y[:,k],Z[:,k]-.003),-1),.006,PULP,6)
def clip(s,w,h):
    with s.at(translate(0,h/2-.13,.075)):
        s.plate(roundrect(w*.41,.32,.075),0,.038,STEEL)
        for x in (-.50,.50):
            cylinder(s,x,.016,.039,.047,.012,EDGE,24)
        # Folded stainless sheet and actual loop spring.
        s.tube([(-.57,-.14,.04),(-.59,-.16,.085),(-.55,-.16,.105),(.55,-.16,.105),(.59,-.16,.085),(.57,-.14,.04)],.028,EDGE,9)
        with s.at(translate(0,.03,.08),rot("x",18)):
            s.plate(roundrect(.92,.27,.04),0,.028,SILVER)
        s.tube([(-.33,.05,.115),(-.31,.23,.19),(-.22,.31,.22),(.22,.31,.22),(.31,.23,.19),(.33,.05,.115)],.028,EDGE,10)
def clipboard(s,texture,clip_on=True):
    s.plate(roundrect(W+.22,H+.25,.10),0,.11,BOARD)
    for j in range(5):
        with s.at(translate(.007*np.sin(j),-.007*j,.112+j*.013),rot("z",(-1)**j*.13)):
            s.plate(roundrect(W-.012,H-.026,.018),0,.010,PULP if j%2 else CREAM)
    with s.at(translate(0,0,.187)):
        paper(s,texture,warp=.009)
        if clip_on:clip(s,W,H)
def pencil(s):
    with s.at(rot("y",90)):
        s.lathe([(0,.0),(.014,.039),(.057,.29)],mat("be9d71",.7,0,4),6,True)
        s.lathe([(0,0),(.014,.052)],mat("343a37",.50,.21),12)
        s.lathe([(.057,.28),(.059,.30),(.059,2.11)],mat("bb873e",.53,.07,3),6,True)
        s.lathe([(.059,2.09),(.063,2.10),(.062,2.31)],SILVER,32)
        for zz in (2.13,2.18,2.24,2.28):s.torus(0,0,zz,.063,.005,STEEL,32)
        s.lathe([(.053,2.31),(.055,2.40),(.046,2.43),(0,2.43)],mat("a86f62",.88),24)
def pen(s):
    s.lathe([(0,0),(.013,.019),(.019,.07),(.048,.26),(.060,.35)],SILVER,42)
    s.lathe([(.058,.34),(.071,.38),(.079,.52),(.070,1.46),(.068,1.65)],PEN,48)
    for z in np.arange(.39,.62,.028):
        s.torus(0,0,z,.074,.005,STEEL,40)
    s.lathe([(.070,1.62),(.078,1.65),(.078,1.74),(.069,1.76),(0,1.76)],BRASS)
    s.tube([(.053,0,1.71),(.104,0,1.68),(.116,0,1.54),(.106,0,1.16),(.087,0,1.10)],.017,BRASS,10)
def envelope(s,w=4.65,h=3.12):
    s.plate(roundrect(w,h,.065),0,.054,KRAFT)
    s.faces([[[-w/2,h/2,.056],[w/2,h/2,.056],[0,-.21,.073]]],mat("c39d6b",.86,0,5))
    for p in [(-w/2,h/2,.060),(w/2,h/2,.060)]:stripe(s,p,(0,-.21,.074),.010,mat("977951",.85))
    for p in [(-w/2,-h/2,.062),(w/2,-h/2,.062)]:stripe(s,p,(.0,.13,.052),.007,mat("ab855a",.87))
    panel(s,-.80,-.94,.061,1.87,.36,PAPER,"filemark")
def receiver(s):
    # Bakelite handset over its angled cradle: microphone, coiled lead and brass label.
    bakelite=mat("30443e",.32,.13,3)
    s.plate(roundrect(1.72,2.35,.22),.0,.12,BLACK)
    s.plate(roundrect(1.64,2.28,.20),.114,.23,bakelite)
    with s.at(translate(0,-.32,.35)):
        for i in range(3):
            for j in range(3):
                with s.at(translate((i-1)*.30,(j-1)*.25,0)):
                    s.plate(roundrect(.235,.183,.048),0,.067,mat("c7bfa3",.52,.1))
    panel(s,0,-.93,.348,.92,.16,PAPER,"shopmark")
    for x in (-.60,.60):
        with s.at(translate(x,.67,.35)):s.plate(roundrect(.26,.54,.09),0,.22,bakelite)
    with s.actor("handset"):
        with s.at(translate(0,.68,.69),rot("z",1.9)):
            # Fair, continuous cross-sections widen into both ear-cups.
            xs=np.linspace(-1.18,1.18,65);ang=np.linspace(0,2*np.pi,51)
            xx,aa=np.meshgrid(xs,ang); cups=np.exp(-((abs(xx)-.91)/.25)**4)
            cap=np.sqrt(np.clip(1-((np.maximum(abs(xx)-1.027,0))/.153)**2,0,1))
            yy=(.145+.194*cups)*np.cos(aa)*cap
            zz=(.14+.110*cups)*np.sin(aa)*cap+.075*(1-(xx/1.18)**2)-.047*cups
            s.grid(np.stack((xx,yy,zz),-1),bakelite)
            for xx in (-.91,.91):
                with s.at(translate(xx,-.16,.0),rot("x",61)):
                    s.lathe([(.22,-.053),(.28,-.03),(.288,.015),(.27,.043),(.23,.050),(0,.053)],BLACK,56)
                    for r,n in [(.0,1),(.086,7),(.163,12)]:
                        for j in range(n):
                            a=2*np.pi*j/n
                            cylinder(s,r*np.cos(a),r*np.sin(a),.052,.021,.003,mat("151d19",.86),12)
    t=np.linspace(0,1,600);ang=t*2*np.pi*21
    s.tube(np.stack((-1.0-1.38*t+.072*np.cos(ang),.47-1.75*t+.18*np.sin(t*np.pi*2)+.060*np.sin(ang),.10+.45*np.exp(-t*20)+.045*np.sin(ang)),-1),.024,BLACK,9)
def keys(s):
    with s.actor("keyring"):
        s.torus(-.30,.02,.156,.403,.033,EDGE,108)
        t=np.linspace(.12,5.62,100)
        s.tube(np.stack((-.30+.394*np.cos(t),.02+.394*np.sin(t),.188-.045*t/6.1),-1),.028,STEEL,12)
        with s.at(translate(-.25,-.22,.073),rot("z",-113)):
            bow=roundrect(.94,.79,.15).difference(Point(-.266,0).buffer(.093,quad_segs=24))
            s.plate(bow,0,.115,BLACK)
            with s.at(translate(.022,0,.116)):
                s.plate(roundrect(.57,.53,.092),0,.018,mat("3e4844",.46,.15,3))
                for y in [-.112,.013,.137]:s.box(.032,y,.018,.29,.014,.01,STEEL)
            blade=Polygon([(.44,.151),(1.72,.151),(1.83,.04),(1.75,-.12),(1.54,-.12),(1.48,-.021),(1.38,-.13),(1.24,-.06),(1.11,-.16),(.99,-.076),(.88,-.15),(.44,-.15)])
            s.plate(blade,.029,.066,EDGE)
            s.box(1.09,.083,.096,1.23,.024,.013,STEEL)
        with s.at(translate(.87,.28,.080),rot("z",10)):
            shape=roundrect(2.16,1.12,.10).difference(Point(-.88,0).buffer(.087,quad_segs=24))
            s.plate(shape,0,.043,KRAFT,"keytag")
            washer(s,-.88,0,.033,.122,.073,BRASS)
def desk(kind):
    s=Scene(kind);s.light=(-.64,-.36,1.);s.center=(0,0,.25);s.lightRadius=5.7
    workbench(s,True)
    if kind=="dispatch":
        with s.at(translate(1.41,-.38,.004),rot("z",-9),scale(.64)):
            clipboard(s,"job",False)
        with s.at(translate(-1.15,.43,0),rot("z",8)):receiver(s)
        with s.at(translate(.48,-1.58,.21),rot("z",-17)):pencil(s)
    if kind=="intake":
        with s.at(translate(-.28,.0,.02),rot("z",-6)):
            clipboard(s,"inspect")
        with s.at(translate(1.8,-1.4,.078),rot("z",78)):pencil(s)
        with s.at(translate(2.23,.90,.075),rot("z",14),scale(.44)):clipboard(s,"job",False)
    if kind in ("estimate","released","approval","compare"):
        if kind=="compare":
            with s.at(translate(-1.82,-.04,.018),rot("z",4),scale(.9)):clipboard(s,"v1approved")
            with s.at(translate(1.38,.05,.14),rot("z",-4),scale(.89)):clipboard(s,"v2")
            with s.at(translate(-.1,-2.10,.095),rot("z",-5)):pencil(s)
        else:
            with s.at(translate(-.05,.03,.003),rot("z",0)):
                clipboard(s,{"approval":"v2","released":"v1approved","estimate":"v1"}[kind])
            with s.at(translate(2.25,.48,.07),rot("z",13),scale(.48)):
                clipboard(s,"job",False)
            with s.at(translate(-2.62,.85,.005),rot("z",73)):envelope(s,2.6,1.5)
            if kind!="approval":
                with s.at(translate(1.84,-1.44,.10),rot("z",80),rot("y",86)):pen(s)
            else:
                with s.actor("signature"):
                    ink(s)
                with s.actor("pen"):
                    with s.at(rot("z",23),rot("y",32)):pen(s)
    if kind=="handoff":
        with s.at(translate(-.15,.12,.003),rot("z",-8)):envelope(s,5.60,3.56)
        with s.at(translate(-1.09,.38,.100),rot("z",8)):
            paper(s,"receipt",1.78,2.79,.013)
        with s.at(translate(.43,-.17,.102),rot("z",-7)):
            keys(s)
        with s.at(translate(2.78,1.32,.08),rot("z",82)):pencil(s)
    return s
