"""Native offline GL pipeline: world-space material response, shadow pass, thin-lens finish."""
import math
import moderngl as gl
import numpy as np
from PIL import Image, ImageDraw

from geometry import unit

VERT = """#version 330
in vec3 p,n,albedo,props; in vec2 uv;
uniform mat4 M,VP,shadowVP;
out vec3 P,N,col,pr; out vec2 UV; out vec4 shadowPos;
void main(){vec4 q=M*vec4(p,1);P=q.xyz;N=normalize(mat3(M)*n);col=albedo;pr=props;UV=uv;shadowPos=shadowVP*q;gl_Position=VP*q;}
"""
SHADOW_V = """#version 330
in vec3 p; uniform mat4 VP,M; void main(){gl_Position=VP*M*vec4(p,1);}
"""
SHADOW_F = """#version 330
void main(){}
"""
FRAG = """#version 330
in vec3 P,N,col,pr; in vec2 UV; in vec4 shadowPos; out vec4 pixel;
uniform sampler2D artwork,grainMap; uniform sampler2DShadow shadowMap;
uniform vec3 eye, light; uniform float keyWarm,signPhase,stage;
float sm(float x){return clamp(x,0.,1.);}
vec3 environment(vec3 r,float ro){
 float sk=sm(r.z*.55+.5);
 vec3 base=mix(vec3(.085,.071,.055),vec3(.26,.34,.36),sk);
 float az=atan(r.y,r.x);
 float strip=exp(-pow((r.z-.63)/(.052+ro*.31),2.))*(.43+.57*smoothstep(-.7,.2,cos(az+1.22)));
 float softbox=exp(-pow(dot(r,normalize(vec3(.18,1.,.44)))/(.14+ro*.26),2.))*smoothstep(-.35,.45,r.x)*smoothstep(-.2,.5,r.z);
 float hot=pow(max(dot(r,normalize(vec3(-.7,-.3,.7))),0.),mix(95.,6.,ro));
 return base+vec3(1.06,1.35,1.45)*strip*1.7+vec3(1.45,.96,.59)*softbox*1.9+vec3(2.4,1.7,1.03)*hot;
}
float shade(vec3 n){
 vec3 p=shadowPos.xyz/shadowPos.w*.5+.5; if(any(lessThan(p,vec3(0)))||any(greaterThan(p,vec3(1))))return 1.;
 float b=.00023+.00046*(1.-sm(dot(n,light))); float v=0.;
 const vec2 o[9]=vec2[9](vec2(0),vec2(.91,.3),vec2(-.73,.55),vec2(.4,-.78),vec2(-.22,-.96),vec2(.1,.93),vec2(-.95,-.26),vec2(.88,-.36),vec2(-.42,.37));
 for(int j=0;j<9;j++){v+=texture(shadowMap,vec3(p.xy+o[j]*.0016,p.z-b));}
 return v/9.;
}
void main(){
 vec3 n=normalize(N),v=normalize(eye-P);
 if(dot(n,v)<0.)n=-n;
 vec3 w=abs(n); w=pow(w,vec3(5.)); w/=max(.00001,w.x+w.y+w.z);
 vec4 g=texture(grainMap,P.xy*.37)*w.z+texture(grainMap,P.xz*.37)*w.y+texture(grainMap,P.yz*.37)*w.x;
 vec4 fine=texture(grainMap,P.xy*1.91+P.z*.37);
 int mode=int(pr.z+.1);
 vec4 surface=texture(artwork,UV),scuff=vec4(0.);
 if(mode==10){scuff=texture(artwork,vec2((P.x+4.17)/2.95,(P.z-1.33)/1.04));surface=vec4(1.);}
 if((mode==11 && UV.x>signPhase)||(mode==13 && surface.a<.36))discard;
 vec3 a=pow(col*surface.rgb,vec3(2.2));
 float ro=pr.x,me=pr.y;
 float scatter=(g.r-.5);
 if(mode==1){a*=.80+.34*g.r+.13*g.b; ro=clamp(ro+.16*scatter+(.5-g.b)*.10,.1,.9); n=normalize(n+(vec3(g.g-.5,g.b-.5,0.)-n*dot(n,vec3(g.g-.5,g.b-.5,0.)))*.068); }
 if(mode==2){a*=.72+.55*fine.g+.16*g.r;ro+=scatter*.08;}
 if(mode==3||mode==10){a*=.88+.21*fine.g+.12*g.r;ro+=scatter*.033;
 a=mix(a,pow(scuff.rgb,vec3(2.2)),scuff.a);ro=mix(ro,.78,scuff.a);me=mix(me,.057,scuff.a);}
 if(mode==4){vec4 wood=texture(grainMap,vec2(P.x*.045,P.y*.82+sin(P.x*.57+P.y)*.025));float ring=.5+.5*sin((P.y+sin(P.x*.47)*.021+wood.r*.114)*96.);a*=.56+.55*wood.r+.23*ring+.13*wood.b;ro+=.09*ring;}
 if(mode==5||mode==11){a*=.92+.105*fine.g+.055*g.r;}
 if(mode==6){a*=.70+.50*g.r+.32*g.b;ro+=scatter*.13;}
 if(mode==6){float oxide=smoothstep(.48,.73,g.r*.72+fine.g*.28);a=mix(a,a*vec3(1.12,.75,.51),oxide*.62);ro+=oxide*.14;}
 if(mode==1||mode==6){float grooves=smoothstep(.62,.78,g.b);a*=1.+grooves*.31;ro-=grooves*.08;}
 if(mode==7){a*=.88+.22*g.r;}
 if(mode==8){a*=.59+.55*g.r+.24*fine.g;}
 float sh=shade(n);
 float ndl=max(0.,dot(n,light)), sky=sm(n.z*.5+.5);
 vec3 key=mix(vec3(1.03,1.10,1.10),vec3(1.27,1.02,.77),keyWarm);
 // A grazing window through a real shop bay: the subject crosses a pool of
 // illumination while distant shelving, recesses and the return wall fall away.
 float wt=stage==0.?P.x+.55*P.z+2.2:P.x*.49+P.y*.49-P.z*.32+.1;
 float band=.59+.49*exp(-.29*wt*wt);
 float window=.84+.16*smoothstep(-.6,.6,sin(2.55*wt-.68));
 float depthFall=stage==0.?mix(1.,.38,smoothstep(2.8,8.5,P.y)):mix(1.,.33,smoothstep(1.0,4.3,P.y));
 vec3 fill=vec3(.14,.205,.234)*(.52+.44*sky)+vec3(.075,.049,.032)*(1.-sky);
 if(stage==2.){key=vec3(1.30,1.00,.66);fill*=vec3(.73,.81,1.05);depthFall*=mix(1.,.41,smoothstep(.90,2.8,P.y));}
 vec3 diff=a*(1.-me)*(fill+key*ndl*(.10+1.53*sh)*band*window)*depthFall;
 vec3 f0=mix(vec3(.047),a,me);
 float nv=sm(dot(n,v)), fres=pow(1.-nv,5.);
 vec3 refl=environment(reflect(-v,n),ro)*(f0+(1.-f0)*fres*(1.-ro*.8))*(1.-ro*.51)*(.46+.54*sh)*mix(.67,1.16,band)*depthFall;
 vec3 h=normalize(light+v);
 float hot=pow(max(dot(h,n),0.),mix(350.,8.,ro*ro))*mix(3.5,.34,ro)*sh;
 vec3 c=diff+refl+key*f0*hot;
 if(stage==2.){vec3 r=reflect(-v,n);float sweep=exp(-pow((r.z-.50)/(.06+ro*.16),2.));
 c+=sweep*f0*vec3(1.24,.66,.24)*.48*depthFall;c*=.91;}
 if(mode==7)c+=a*.45;
 if(mode==9)c=a*2.;
 c*=1.12;
 // Filmic shoulder keeps the ink and paint dense, without clipping paper to white.
 c=vec3(1.)-exp(-c*1.47);
 if(mode==12){vec3 env=environment(reflect(-v,n),.12);vec3 rr=pow(1.-exp(-env*.97),vec3(1./2.2));
     pixel=vec4(rr,clamp(.065+.19*env.r+.16*fres,.085,.45));return;}
 pixel=vec4(pow(max(vec3(0),c),vec3(1./2.2)),1.);
}
"""
SCREEN_V="""#version 330
out vec2 uv;
void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=p;gl_Position=vec4(p*2.-1.,0,1);}
"""
SCREEN_F="""#version 330
uniform sampler2D beauty,zbuf;uniform float focus,iris,frame,fade;uniform vec2 size;
in vec2 uv;out vec4 pixel;
float depth(vec2 p){float v=texture(zbuf,p).r*2.-1.;return 2.*.06*70./(70.06-v*69.94);}
float random(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){
 vec2 stepP=1./size;float z=depth(uv);
 float rad=clamp(abs(1./max(z,.08)-1./focus)*iris,0.,18.)*size.y/1080.;
 vec3 center=texture(beauty,uv).rgb,c=center;
 float total=1.;float spin=.72;
 for(int i=0;i<20;i++){float j=float(i)+.4;float a=j*2.39996+spin;vec2 d=vec2(cos(a),sin(a))*sqrt(j/20.);vec2 q=uv+d*stepP*rad;float zz=depth(q);
 float weight=(zz<z-.13 && z>focus)? .1:1.;c+=texture(beauty,q).rgb*weight;total+=weight;}
 c/=total;
 vec3 lc=texture(beauty,uv-vec2(stepP.x,0.)).rgb,rc=texture(beauty,uv+vec2(stepP.x,0.)).rgb;
 vec3 tc=texture(beauty,uv-vec2(0.,stepP.y)).rgb,bc=texture(beauty,uv+vec2(0.,stepP.y)).rgb;
 vec3 luma=vec3(.21,.72,.07);float fx=abs(dot(rc-lc,luma)),fy=abs(dot(tc-bc,luma));
 c=mix(c,(lc+rc+tc+bc)*.25,smoothstep(.11,.49,fx+fy)*.35*(1.-smoothstep(0.,2.,rad)));
 // Depth-aware local contact occlusion near washers, paper edges and tool feet.
 float ao=0.;
 for(int i=0;i<8;i++){float a=float(i)*.7854+.3;vec2 q=uv+vec2(cos(a),sin(a))*stepP*(4.+float(i%3)*3.)*size.y/1080.;float dz=z-depth(q);ao+=smoothstep(.012,.057,dz)*(1.-smoothstep(.11,.52,dz));}
 c*=1.-ao*.015;
 vec2 e=uv-.5; c*=1.-.24*dot(e*vec2(1.,.84),e*vec2(1.,.84));
 float Y=dot(c,vec3(.21,.72,.07));c+=(random(gl_FragCoord.xy+mod(frame,19.)*7.)-.5)*(.0075+.003*Y);
 pixel=vec4(c*fade,1);
}
"""

def look(eye,target):
    f=unit(np.asarray(target)-eye); s=unit(np.cross(f,[0,0,1])); u=np.cross(s,f)
    m=np.eye(4);m[:3,:3]=[s,u,-f];m[:3,3]=-m[:3,:3]@eye
    return m
def perspective(fov,aspect):
    t=1/math.tan(math.radians(fov*.5)); a=.06;b=70.
    return np.array([[t/aspect,0,0,0],[0,t,0,0],[0,0,(b+a)/(a-b),2*b*a/(a-b)],[0,0,-1,0.]])
def ortho(rad,near=.1,far=40.):
    return np.array([[1/rad,0,0,0],[0,1/rad,0,0],[0,0,-2/(far-near),-(far+near)/(far-near)],[0,0,0,1]])
def put(program,name,m):
    program[name].write(np.asarray(m,dtype="f4").T.copy().tobytes())

def surface_noise():
    rng=np.random.default_rng(2317); n=512
    def field(w,h):
        im=Image.fromarray(rng.integers(0,256,(h,w),dtype=np.uint8))
        return np.asarray(im.resize((n,n),Image.Resampling.BICUBIC)).astype(float)/255
    broad=sum(weight*field(k,k) for k,weight in [(8,.26),(20,.29),(46,.19),(113,.13),(512,.13)])
    fine=field(512,512)
    scratch=Image.fromarray((field(120,512)*55+105).astype("uint8")); draw=ImageDraw.Draw(scratch)
    for _ in range(780):
        x,y=rng.integers(0,n,2); length=rng.uniform(2,64)
        draw.line((x,y,x+length,y+rng.normal(0,.9)),fill=int(rng.choice((65,90,165,192,211))),width=1)
    return Image.fromarray(np.stack(((broad*255).astype("uint8"),(fine*255).astype("uint8"),np.asarray(scratch)),2))

class Lens:
    def __init__(self,w,h,textures):
        self.w=w;self.h=h
        c=self.c=gl.create_standalone_context(require=330)
        print("Renderer:",c.info["GL_RENDERER"], flush=True)
        self.main=c.program(vertex_shader=VERT,fragment_shader=FRAG)
        self.shadow=c.program(vertex_shader=SHADOW_V,fragment_shader=SHADOW_F)
        self.post=c.program(vertex_shader=SCREEN_V,fragment_shader=SCREEN_F)
        self.full=c.vertex_array(self.post,[])
        self.color=c.texture((w,h),3);self.color.repeat_x=self.color.repeat_y=False
        self.z=c.depth_texture((w,h));self.z.compare_func="";self.z.repeat_x=self.z.repeat_y=False
        self.fbo=c.framebuffer([self.color],self.z)
        self.finish=c.simple_framebuffer((w,h),components=3)
        self.sd=c.depth_texture((2048,2048));self.sd.compare_func="<=";self.sd.repeat_x=self.sd.repeat_y=False
        self.sf=c.framebuffer(depth_attachment=self.sd)
        self.textures={}
        for name,img in {"plain":Image.new("RGB",(2,2),"white"),"noise":surface_noise(),**textures}.items():
            im=img.convert("RGBA").transpose(Image.Transpose.FLIP_TOP_BOTTOM)
            tex=c.texture(im.size,4,im.tobytes());tex.build_mipmaps();tex.filter=(gl.LINEAR_MIPMAP_LINEAR,gl.LINEAR)
            tex.anisotropy=min(8,c.max_anisotropy)
            if name!="noise": tex.repeat_x=tex.repeat_y=False
            self.textures[name]=tex
        self.main["artwork"]=0;self.main["grainMap"]=1;self.main["shadowMap"]=2
        self.post["beauty"]=0;self.post["zbuf"]=1;self.post["size"]=(w,h)
        self.batches=[]
    def load(self,s):
        for _,_,v,a,b in self.batches: a.release();b.release();v.release()
        self.batches=[]
        for (group,tex),chunks in s.parts.items():
            v=self.c.buffer(np.concatenate(chunks).tobytes())
            va=self.c.vertex_array(self.main,[(v,"3f 3f 2f 3f 3f","p","n","uv","albedo","props")])
            vs=self.c.vertex_array(self.shadow,[(v,"3f 44x","p")])
            self.batches.append((group,tex,v,va,vs))
        self.scene=s
        self.light=unit(getattr(s,"light",(-.58,-.37,1.)))
        ctr=np.array(getattr(s,"center",(0,0,.3)))
        self.lvp=ortho(getattr(s,"lightRadius",6.3))@look(ctr+self.light*17,ctr)
    def frame(self,cam,frame,actors=None,sign=1.,warm=.65,fade=1):
        eye,target,fov,focus,iris=cam;eye=np.asarray(eye)
        actors=actors or {}; identity=np.eye(4)
        self.c.enable(gl.DEPTH_TEST)
        self.sf.use();self.sf.clear(depth=1.);put(self.shadow,"VP",self.lvp)
        for group,tex,v,va,vs in self.batches:
            if group in ("signature","lampglass","die"):continue
            put(self.shadow,"M",actors.get(group,identity));vs.render()
        self.fbo.use();self.fbo.clear(.19,.234,.24,1.,depth=1.)
        self.textures["noise"].use(1);self.sd.use(2)
        put(self.main,"VP",perspective(fov,self.w/self.h)@look(eye,target)); put(self.main,"shadowVP",self.lvp)
        self.main["eye"]=tuple(eye);self.main["light"]=tuple(self.light)
        self.main["keyWarm"]=warm;self.main["signPhase"]=sign;self.main["stage"]={"car":0,"parts":2}.get(self.scene.kind,1)
        for group,tex,v,va,vs in sorted(self.batches,key=lambda row:row[0]=="lampglass"):
            if group=="lampglass":
                self.c.enable(gl.BLEND);self.c.blend_func=gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA
            put(self.main,"M",actors.get(group,identity));self.textures[tex].use(0);va.render()
        self.c.disable(gl.BLEND)
        self.finish.use();self.c.disable(gl.DEPTH_TEST);self.color.use(0);self.z.use(1)
        self.post["focus"]=focus or float(np.linalg.norm(np.asarray(target)-eye))
        self.post["iris"]=iris;self.post["frame"]=frame;self.post["fade"]=fade
        self.full.render(vertices=3)
        return self.finish.read(components=3,alignment=1)
