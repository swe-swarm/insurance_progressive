"""Original diegetic print. These maps go on paper, aluminum, plastic and leather."""
from functools import lru_cache
from pathlib import Path
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

FONTS=Path(os.environ.get("WINDIR",r"C:\Windows"))/"Fonts"
FACE={"sans":"arial.ttf","bold":"arialbd.ttf","cond":"bahnschrift.ttf","mono":"consola.ttf","heavy":"consolab.ttf","serif":"georgia.ttf","italic":"georgiai.ttf","hand":"segoepr.ttf"}
@lru_cache()
def font(n,s):
    return ImageFont.truetype(str(FONTS/FACE[n]),s)
INK="#253731"; TEAL="#275755"; MUTE="#5a665b"; RUST="#93482a"; RULE="#849084"

def text(d,xy,txt,n="sans",s=28,c=INK,anchor=None):
    d.text(xy,txt,font=font(n,s),fill=c,anchor=anchor,stroke_width=0)
def line(d,pts,c=RULE,w=2):
    d.line(pts,fill=c,width=w,joint="curve")
def sheet_bg(rgb=(242,235,214),W=1260,H=1680):
    return Image.new("RGB",(W,H),rgb)
def label(d,x,y,a):
    text(d,(x,y),a,"mono",24,MUTE)
def barcode(d,x,y,w,h,code):
    rng=np.random.default_rng(code);pos=x
    while pos < x+w:
        ink=int(rng.choice((2,3,4,7)));d.rectangle((pos,y,min(pos+ink,x+w),y+h),fill=INK);pos+=ink+int(rng.choice((2,4,6)))
def diagram(d,x,y,w,h, kind="car"):
    def path(pts,color=TEAL,width=4):
        line(d,[(x+u*w,y+v*h) for u,v in pts],color,width)
    if kind=="car":
        path([(0,.65),(.06,.46),(.32,.39),(.45,.12),(.67,.12),(.8,.39),(.94,.45),(.99,.57),(.98,.78),(.91,.8)])
        path([(.10,.79),(.03,.77),(.0,.65)]);path([(.26,.79),(.73,.79)])
        path([(.34,.4),(.47,.19),(.55,.19),(.55,.42),(.34,.4),(.32,.56)])
        path([(.59,.18),(.66,.18),(.76,.4),(.59,.42),(.59,.18)])
        for u in (.18,.82):
            d.ellipse((x+(u-.079)*w,y+.57*h,x+(u+.079)*w,y+.95*h),outline=TEAL,width=5)
            d.ellipse((x+(u-.038)*w,y+.67*h,x+(u+.038)*w,y+.85*h),outline=TEAL,width=3)
        path([(.04,.47),(.15,.49),(.11,.55),(.03,.56)])
        for j in range(6):path([(.03+j*.017,.67),(.054+j*.017,.54)],RUST,3)
    else:
        path([(.02,.54),(.36,.54),(.44,.32),(.67,.32),(.79,.48),(.96,.48),(.96,.66),(.72,.66),(.62,.53),(.51,.53),(.40,.76),(.02,.76),(.02,.54)])
        for u,v in [(.13,.64),(.88,.56)]: d.ellipse((x+w*u-10,y+h*v-10,x+w*u+10,y+h*v+10),outline=TEAL,width=3)
        path([(.05,.17),(.93,.17)],RULE,2);path([(.06,.11),(.06,.23)],RULE,2);path([(.93,.11),(.93,.23)],RULE,2)
def header(d,kicker,folio,title,sub):
    d.rectangle((0,0,1260,36),fill=TEAL)
    text(d,(78,88),kicker,"heavy",32,TEAL);text(d,(1180,88),folio,"mono",28,TEAL,"ra")
    line(d,[(78,154),(1180,154)],TEAL,5)
    text(d,(72,176),title,"serif",94,INK)
    text(d,(78,315),sub,"mono",29,MUTE)
    line(d,[(78,388),(1180,388)],TEAL,3)
def field(d,x,y,title,value):
    label(d,x,y,title);text(d,(x,y+39),value,"sans",36)
def signature(d, x,y,w,h, c="#204e61"):
    pts=[(.01,.77),(.18,.16),(.25,.08),(.21,.43),(.12,.87),(.08,.88),(.09,.79),(.33,.40),(.32,.65),(.40,.45),(.43,.48),(.38,.70),(.48,.48),(.5,.5),(.48,.66),(.63,.25),(.53,.65),(.64,.46),(.64,.62),(.69,.47),(.68,.62),(.77,.44),(.75,.61),(.91,.48),(.97,.40)]
    line(d,[(x+u*w,y+v*h) for u,v in pts],c,max(3,round(h*.052)))
    line(d,[(x+.24*w,y+.84*h),(x+.92*w,y+.60*h)],c,max(2,round(h*.028)))
def form(version,signed=False):
    im=sheet_bg((245,235,213) if version==1 else (235,239,221));d=ImageDraw.Draw(im)
    header(d,"NORTH BAY   /   COLLISION WORKS",f"REPAIR ORDER   0417 / 0{version}","Repair estimate" if version==1 else "Revised estimate","CUSTOMER COPY     /     BODY & REFINISH     /     BAY 04")
    field(d,78,427,"CUSTOMER","Maya");field(d,452,427,"REPRESENTATIVE","Jordan");field(d,918,427,"REVISION",f"0{version} of 0{version}")
    line(d,[(78,541),(1180,541)],RULE,2)
    label(d,78,580,"01   /   SCOPE OF WORK")
    text(d,(75,630),"Front bumper assembly","bold",54)
    text(d,(78,724),"Remove, repair and refinish outer cover.","sans",33)
    text(d,(78,784),"Inspect mounting points on strip-down.","sans",33)
    diagram(d,854,654,299,142,"bracket")
    d.rectangle((78,886,1180,943),fill=TEAL)
    if version==2:
        text(d,(99,893),"REVISED ESTIMATE","heavy",38,"#f4ecd3")
        text(d,(1155,899),"RO 0417 / 02","mono",27,"#f4ecd3","ra")
        text(d,(99,963),"Previous estimate","sans",39,MUTE)
        text(d,(1154,960),"$4,200.00","mono",41,MUTE,"ra")
        line(d,[(78,1028),(1180,1028)])
        text(d,(97,1053),"Mounting bracket","bold",70,INK)
        text(d,(1156,1044),"+$900.00","heavy",83,RUST,"ra")
        line(d,[(78,1161),(1180,1161)],TEAL,4)
        text(d,(98,1199),"Revised total","bold",64,INK)
        text(d,(1158,1179),"$5,100.00","heavy",93,INK,"ra")
    else:
        text(d,(101,896),"LINE     DESCRIPTION","heavy",28,"#f4ecd3")
        text(d,(1151,896),"AMOUNT","heavy",28,"#f4ecd3","ra")
        text(d,(100,978),"01","mono",32,MUTE);text(d,(240,978),"Body repair & refinish","sans",39,INK);text(d,(1153,978),"$4,200.00","heavy",40,INK,"ra")
        line(d,[(78,1043),(1180,1043)])
        label(d,80,1210,"ESTIMATE TOTAL");text(d,(1160,1179),"$4,200.00","serif",85,INK,"ra")
    line(d,[(78,1310),(1180,1310)],TEAL,4)
    label(d,80,1343,"AUTHORIZATION   /   CLAIMS REPRESENTATIVE")
    if signed:signature(d,150,1397,314,100)
    line(d,[(79,1506),(764,1506)],RULE,2)
    text(d,(80,1523),"JORDAN     /     REPAIR AUTHORIZATION","mono",23,TEAL)
    barcode(d,925,1420,210,67,40+version)
    text(d,(925,1518),f"NB-0417 / V{version}","mono",23,TEAL)
    return im
def inspection():
    im=sheet_bg(); d=ImageDraw.Draw(im)
    header(d,"NORTH BAY   /   SERVICE INTAKE","SHOP RECORD   0417","Condition record","INSPECTION SHEET     /     FRONT CORNER")
    field(d,78,423,"CUSTOMER","Maya");field(d,510,423,"ASSEMBLY","Front bumper")
    label(d,78,590,"FIG. 01   /   DAMAGE REFERENCE");diagram(d,135,660,990,430)
    line(d,[(78,1142),(1180,1142)],TEAL,3)
    text(d,(78,1190),"Surface scrape at front corner.","hand",52,TEAL)
    text(d,(78,1328),"Inspect behind the cover.","hand",50,RUST)
    line(d,[(78,1490),(1180,1490)])
    text(d,(80,1510),"RECORDED BY  /  BODY SHOP     •     RO 0417","mono",26)
    barcode(d,840,1570,308,50,417)
    return im
def jobcard():
    im=sheet_bg((224,181,105));d=ImageDraw.Draw(im)
    d.rectangle((72,82,1188,1590),outline=INK,width=5)
    text(d,(129,147),"SERVICE DESK   /   NORTH BAY","heavy",43); line(d,[(124,225),(1128,225)],INK,4)
    text(d,(109,286),"Repair order","serif",102);text(d,(110,438),"0417","cond",260)
    line(d,[(128,814),(1127,814)],INK,4);field(d,133,868,"CONTACT","Maya");field(d,670,868,"ASSIGNED TO","Jordan")
    text(d,(130,1070),"Call shop","hand",92,TEAL);text(d,(130,1237),"inspection sheet","hand",68,TEAL)
    barcode(d,134,1430,430,68,77)
    return im
def receipt():
    im=Image.new("RGB",(600,940),(240,231,207));d=ImageDraw.Draw(im)
    text(d,(40,48),"NORTH BAY","heavy",66);text(d,(43,149),"REPAIR RECEIPT","mono",34)
    line(d,[(42,218),(556,218)],INK,3)
    text(d,(42,263),"RO 0417","mono",44);text(d,(42,350),"RELEASE COPY","heavy",43,TEAL)
    text(d,(42,470),"EST. 01    4,200","mono",33);text(d,(42,545),"SUP. 02      900","mono",33)
    line(d,[(42,624),(556,624)],INK,3)
    text(d,(42,660),"TOTAL      5,100","heavy",37)
    barcode(d,50,805,440,74,728)
    return im
def tag():
    im=Image.new("RGB",(766,416),(214,156,71));d=ImageDraw.Draw(im)
    d.rounded_rectangle((18,17,750,400),radius=20,outline=INK,width=4)
    text(d,(147,41),"NORTH BAY    /    KEY CONTROL","heavy",29)
    line(d,[(147,89),(711,89)],INK,3)
    text(d,(142,103),"0417","cond",157)
    text(d,(153,316),"RELEASE TO   /   MAYA","mono",32)
    return im
def ruler():
    im=Image.new("RGB",(1400,200),(190,196,185));d=ImageDraw.Draw(im)
    for i in range(131):
        x=28+i*10; h=64 if i%10==0 else 40 if i%5==0 else 24
        line(d,[(x,0),(x,h)],INK,2)
        if i%10==0:text(d,(x+2,71),str(i//10),"mono",27)
    text(d,(55,143),"BODY SHOP     •     METRIC     /     mm","mono",22)
    return im
def smallmap(words,bg,fg,size=(600,150)):
    im=Image.new("RGB",size,bg);d=ImageDraw.Draw(im)
    text(d,(size[0]//2,size[1]//2),words,"heavy",int(size[1]*.44),fg,"mm");return im
def die_stamp():
    im=Image.new("RGBA",(674,156),(0,0,0,0));d=ImageDraw.Draw(im)
    text(d,(22,10),"LH   •   417 B","heavy",97,(49,56,48,242))
    pix=np.asarray(im).copy();rng=np.random.default_rng(417)
    pix[:,:,3]=np.where(rng.random(pix.shape[:2])<.17,0,pix[:,:,3])
    return Image.fromarray(pix)
def scuff_map():
    # Tangential rubber transfer first, then individual scratches cut through the
    # rubbed clearcoat. Transparent texels leave the underlying metal-flake finish.
    w,h=2048,784;rng=np.random.default_rng(1995);im=Image.new("RGBA",(w,h));d=ImageDraw.Draw(im)
    for layer,count in enumerate((850,1180,590,410)):
        for _ in range(count):
            x=np.clip(rng.normal(w*.46,w*.192),70,w-180)
            y=h*.50-(x-w*.46)*.145+12*np.sin(x*.0067)+rng.normal(0,43)*(1.-min(.65,abs(x-w*.46)/w))
            leng=rng.uniform(8,182)*(1.55 if layer==0 else 1)
            thick=int(rng.choice((1,1,2,3,4,5,8))) if layer!=0 else int(rng.integers(4,16))
            t=np.linspace(0,1,11);xx=x+leng*t
            yy=y-leng*t*.145+1.85*np.sin(t*4+x*.023)+rng.normal(0,.37,len(t))
            colors=([(38,43,39,65),(45,48,43,85),(69,72,61,72)],[(83,86,76,160),(104,101,83,134),(40,46,43,124)],[(155,151,127,190),(128,124,105,165),(181,168,143,150)],[(200,198,178,189),(166,168,157,176),(96,99,88,175)])[layer]
            c=colors[int(rng.integers(len(colors)))]
            d.line(list(zip(xx,yy)),fill=c,width=thick)
        if layer==0:im=im.filter(ImageFilter.GaussianBlur(2.2));d=ImageDraw.Draw(im)
    return im
def materials():
    return {"v1":form(1),"v1approved":form(1,True),"v2":form(2),"inspect":inspection(),"job":jobcard(),"receipt":receipt(),"keytag":tag(),"scale":ruler(),"die":die_stamp(),"scuff":scuff_map(),
        "railmark":smallmap("LH   /   417-B","#667775","#d4d5be"),"bay":smallmap("BAY  04","#215054","#e4d5ad"),"filemark":smallmap("MAYA    /    RELEASE","#c59d67","#3d3f31"),"shopmark":smallmap("NORTH  BAY","#3a4e4b","#e3d8b6")}
