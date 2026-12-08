"""Hand-built front clip, exposed mounting hardware, metalwork and shop setting."""
import math
import numpy as np
from shapely.geometry import Point, Polygon, box as rect
from shapely.ops import unary_union

from geometry import *

ENAMEL=mat("207682",.26,.60,3)
RIM=mat("425351",.3,.84,1)
TIRE=mat("292e2c",.81,.03,2)
GRILLE=mat("24302f",.42,.58,1)
AMBER=mat("d48e3b",.23,.46,7)
LAMP=mat("cfdbcf",.19,.79,1)
RUST=mat("79573c",.75,.29,6)
OLD=mat("63736c",.50,.74,6)
BENCH=mat("43514a",.71,.15,8)
TOWEL=mat("56645f",.87,0,2)
def stripe(s,p,q,r,m):
    s.tube([p,q],r,m,8)
def panel(s,x,y,z,w,h,m,texture):
    with s.at(translate(x,y,z)):
        s.grid([[(-w/2,-h/2,0),(w/2,-h/2,0)],[(-w/2,h/2,0),(w/2,h/2,0)]],m,texture)
def cylinder(s,x,y,z,r,h,m,n=64):
    with s.at(translate(x,y,z)):
        s.lathe([(0,0),(r*.97,0),(r,.012),(r,max(.014,h-.012)),(r*.97,h),(0,h)],m,n)
def washer(s,x,y,z,R,r,m=STEEL):
    with s.at(translate(x,y,z)):
        s.lathe([(r,0),(R*.96,0),(R,.009),(R,.047),(R*.96,.056),(r,.056),(r-.005,.045),(r-.005,.008),(r,0)],m)
def bolt(s,x,y,z,size=1,lying=0,spin=0):
    with s.at(translate(x,y,z),rot("x",lying),rot("z",spin),scale(size)):
        # A rolled helical crest runs continuously around the recessed shank.
        s.lathe([(0,0),(.085,0),(.103,.017),(.103,.48),(.14,.5),(.218,.505),(.22,.53),(.195,.55)],STEEL,44)
        t=np.linspace(0,2*np.pi*8.7,316)
        s.tube(np.stack((.104*np.cos(t),.104*np.sin(t),.032+t/(np.pi*2)*.046),-1),.015,EDGE,7)
        s.lathe([(.17,.535),(.206,.574),(.206,.705),(.173,.741),(0,.741)],SILVER,6,flat=True)
        for k in range(3):
            ang=k*2.093+.3
            stripe(s,(.069*np.cos(ang),.069*np.sin(ang),.741),(.129*np.cos(ang),.129*np.sin(ang),.742),.007,STEEL)

def wall(s,garage=False):
    s.box(0,10,-.3,40,50,.55,mat("817c6c",.83,0,8))
    for a in (-10,0,10):
        s.box(a,9,.001,.026,36,.01,mat("524e47",.85))
    wallmat=mat("96958a",.82,0,8)
    s.box(0,10,4.4,34,.45,9,wallmat)
    s.box(0,9.72,2.0,34,.04,4,mat("476568",.68,.08))
    s.box(0,9.65,4.02,34,.06,.15,mat("c19455",.65))
    for xx in (-12,-7,-2,3,8,13):
        s.box(xx,9.45,6.1,4.5,.18,2.63,mat("cbdad2",.38,.04,9))
        for k in (-2.24,0,2.24): s.box(xx+k,9.29,6.1,.075,.14,2.7,STEEL)
        s.box(xx,9.30,6.08,4.55,.14,.07,STEEL)
    for xx in [-7,6.9]:
        s.box(xx,6.3,1.35,2.6,1.0,2.7,mat("8f654c",.48,.34,3))
        for k in range(5):
            s.box(xx,5.76,.38+k*.46,2.41,.09,.39,mat("997257",.5,.3,3))
            s.box(xx,5.68,.52+k*.46,1.74,.07,.045,EDGE)
    if garage:
        with s.at(translate(0,9.26,3.05),rot("x",90)):
            panel(s,0,0,0,2.8,.72,PAPER,"bay")
        for xx in (-6.6,7):
            s.box(xx,4.5,3.25,.42,.62,6.5,mat("476568",.5,.32))
            for k in range(4): s.box(xx,4.17,.4+k*.31,.45,.08,.13,mat("be9d5b",.63))

def workbench(s,wood=True):
    wall(s)
    if wood:
        for j in range(10):
            y=(j-4.5)*.94
            s.box(0,y,-.165,16,.932,.33,WOOD if j%3 else mat("aa7951",.58,0,4))
            for x in (-6.8,6.8): cylinder(s,x,y,.002,.045,.006,RIM,20)
    else:
        s.box(0,0,-.2,16,11,.4,mat("526461",.56,.54,6))
        s.plate(roundrect(8.0,5.2,.19),.002,.072,BENCH)
        # Grooves and the low raised edge of the service mat.
        for x in np.arange(-3.8,3.82,.12):
            s.box(x,0,.073,.019,4.89,.010,mat("3b4843",.82,0,2))
        for y in (-2.51,2.51):s.box(0,y,.094,7.71,.035,.045,BLACK)
    s.box(0,3.9,.22,16,.15,.50,mat("45514b",.62,.23,1))
    # Deep-field practicals: oil tin, small parts drawers and a physical lamp.
    for i,(x,y,h) in enumerate([(-4.3,3.0,1.50),(-3.48,3.28,1.03),(4.04,3.24,1.39)]):
        cylinder(s,x,y,.01,.36,h,mat(("b39663","627a79","a67a55")[i],.48,.48,6))
        for z in (.055,h-.09):washer(s,x,y,z,.37,.30,EDGE)
        cylinder(s,x,y,h+.01,.11,.16,BLACK)
    s.box(2.59,3.17,.65,1.7,1,1.3,mat("566366",.55,.45,6))
    for k in range(3):
        s.box(2.59,2.62,.25+k*.39,1.56,.095,.31,mat("667174",.57,.4))
        s.box(2.59,2.54,.26+k*.39,.38,.1,.052,STEEL)
    with s.at(translate(-4.9,1.47,.01)):
        s.lathe([(0,0),(.63,0),(.65,.08),(.56,.17),(.17,.22),(0,.22)],BLACK)
        s.tube([(0,0,.18),(.06,.1,1.8),(.55,.02,2.86),(1.12,-.1,3.17)],.068,STEEL)
        with s.at(translate(1.14,-.1,3.18),rot("y",-19)):
            s.lathe([(.66,-.52),(.68,-.49),(.48,-.14),(.22,.07),(.10,.10)],mat("a99567",.48,.57,6))
            s.lathe([(0,-.46),(.63,-.46)],mat("f0c682",.5,0,9))

def clip_y(x,z,damaged):
    corner=np.clip((np.abs(x)-2.94)/1.42,0,.99998)
    val=-2.0+.029*x*x+.83*(1-np.sqrt(1-corner*corner))+.128*(z-1.68)**2+.11*np.exp(-((z-.84)/.19)**2)-.083*np.sin((z-.58)*2.08)
    if damaged:
        val+=.18*np.exp(-((x+2.75)/.72)**2-((z-1.76-(x+2.6)*.11)/.23)**2)
    return val
def nose_patch(s,xa,xb,za,zb,dam,m):
    X,Z=np.meshgrid(np.linspace(xa,xb,75),np.linspace(za,zb,22));Y=clip_y(X,Z,dam)
    if dam:s.grid(np.stack((X,Y,Z),-1),(*m[:5],10),"scuff")
    else:s.grid(np.stack((X,Y,Z),-1),m)
def wheel(s,x,y,z,side):
    with s.at(translate(x,y,z),rot("y",side*90)):
        s.lathe([(.97,-.33),(1.34,-.34),(1.48,-.27),(1.55,-.14),(1.55,.21),(1.48,.36),(1.34,.44),(1.07,.45),(.97,.39)],TIRE,108)
        for R in (1.16,1.25,1.37):
            s.torus(0,0,.428,R,.013,BLACK,96)
        for j in range(88):
            a=j*2*np.pi/88
            for shift in (0,.13):
                b=a+.035;stripe(s,(1.54*np.cos(a),1.54*np.sin(a),shift-.1),(1.546*np.cos(b),1.546*np.sin(b),shift+.02),.011,BLACK)
        s.lathe([(0,.03),(.86,.03),(1.05,.20),(1.09,.39),(1.03,.46),(.96,.45),(.92,.27)],RIM)
        s.lathe([(0,.17),(.82,.17),(.85,.20),(.82,.22),(0,.22)],STEEL)
        for j in range(9):
            with s.at(rot("z",j*40)):
                s.plate(Polygon([(-.13,.22),(.08,.2),(.28,.91),(.14,1.01),(-.01,.99)]),.26,.115,SILVER)
        cylinder(s,0,0,.28,.355,.16,RIM)
        for j in range(5):
            a=j*2*np.pi/5
            with s.at(translate(.23*np.cos(a),.23*np.sin(a),.439)):
                s.lathe([(.058,0),(.064,.035),(.047,.065),(0,.065)],SILVER,6,True)
def car(damaged=True):
    s=Scene("car");s.lightRadius=8;s.center=(-1,0,2);s.light=(-.84,-.72,1.26)
    wall(s,True)
    nose_patch(s,-4.35,4.35,1.72,2.65,damaged,ENAMEL)
    nose_patch(s,-4.35,4.35,.65,.96,damaged,ENAMEL)
    for a,b in [(-4.35,-1.7),(1.7,4.35)]:
        nose_patch(s,a,b,.959,1.721,damaged,ENAMEL)
    nose_patch(s,-4.35,4.35,2.65,3.38,False,ENAMEL)
    # Recessed radiator, grille vanes and soft lower chin.
    s.box(0,-1.3,1.40,3.7,.3,1.15,BLACK)
    for k in range(5):
        X,Z=np.meshgrid(np.linspace(-1.76,1.76,61),[1.003+k*.15,1.045+k*.15])
        s.grid(np.stack((X,clip_y(X,Z,False)+.095,Z),-1),GRILLE)
    for k in range(-4,5): s.box(k*.35,-1.68,1.36,.045,.21,.76,BLACK)
    # Inset plate mount with recessed bosses, front rubber reveal and parking transducers.
    with s.at(translate(0,clip_y(0,2.22,False)-.047,2.22),rot("x",89)):
        s.plate(roundrect(1.98,.57,.069),0,.047,GRILLE)
        with s.at(translate(0,0,.049)):s.plate(roundrect(1.79,.412,.034),0,.022,BLACK)
        for px in (-.78,.78):
            for pz in (-.135,.135):
                cylinder(s,px,pz,.071,.035,.011,STEEL,24)
                s.box(px,pz,.083,.039,.009,.003,BLACK)
    xs=np.linspace(-4.31,4.31,160);zz=2.56+.024*np.cos(xs*.7)
    s.tube(np.stack((xs,clip_y(xs,zz,False)-.007,zz),-1),.012,mat("214a4d",.49,.32))
    for xx in (-3.86,-1.37,1.37,3.86):
        zz=2.265
        slope=(clip_y(xx+.002,zz,False)-clip_y(xx-.002,zz,False))/.004
        with s.at(translate(xx,clip_y(xx,zz,False)-.016,zz),rot("z",np.degrees(np.arctan(slope))),rot("x",86)):
            s.lathe([(.068,0),(.073,.006),(.07,.016),(.059,.019),(0,.019)],ENAMEL,36)
            s.torus(0,0,.009,.072,.006,GRILLE,32)
    xs=np.linspace(-4.32,4.32,120)
    s.tube(np.stack((xs,clip_y(xs,.64,False),np.full_like(xs,.64)),-1),.070,BLACK,12)
    # Hood crown and fender shoulder.
    X,Y=np.meshgrid(np.linspace(-4.35,4.35,120),np.linspace(0,1,50));yf=clip_y(X,3.38,False)
    YY=yf+Y*(4.4-yf);ZZ=3.38+.48*np.sin(Y*1.45)+.15*np.sin(Y*np.pi)*(1-(X/4.35)**4)
    s.grid(np.stack((X,YY,ZZ),-1),ENAMEL)
    for xx in (-3.47,3.47):
        t=np.linspace(.0,1,90);xs=xx*(1-.073*t);yf=clip_y(xs,3.38,False);ys=yf+t*(4.4-yf)
        zz=3.38+.48*np.sin(t*1.45)+.15*np.sin(t*np.pi)*(1-(xs/4.35)**4)
        s.tube(np.stack((xs,ys,zz+.0001),-1),.012,GRILLE)
    for side in (-1,1):
        x=side*4.35; yy=np.linspace(-.96,4.42,144)
        bot=.69+np.sqrt(np.maximum(0,1.71**2-(yy-2.32)**2));bot=np.where(abs(yy-2.32)<1.71,1.52+np.sqrt(np.maximum(0,1.71**2-(yy-2.32)**2)),.71)
        a=np.linspace(0,1,20)[:,None];zz=bot*(1-a)+(3.38+.48*np.sin(np.clip((yy+.96)/5.36,0,1)*1.45))*a
        fade=np.clip((yy+.96)/.84,0,1)
        xx=x+side*(.07*np.sin(a*np.pi)-.045*np.maximum(0,1-a*3)**2)*fade
        front=clip_y(4.35,zz,False)
        yys=front+(yy+.96)/5.38*(4.42-front)
        # Do not move the wheel opening away from its tire.
        yys=yys*(1-fade)+np.broadcast_to(yy,zz.shape)*fade
        s.grid(np.stack((np.broadcast_to(xx,zz.shape),yys,zz),-1),ENAMEL)
        theta=np.linspace(.06,np.pi-.06,100); wheel(s,side*4.02,2.32,1.53,side)
        s.tube(np.stack((np.full_like(theta,side*4.26),2.32+1.72*np.cos(theta),1.53+1.72*np.sin(theta)),-1),.048,BLACK)
        # A tapered headlamp housing with two fully turned projector optics,
        # faceted reflector cells, an amber side marker and a continuous gasket.
        u=np.linspace(0,1,96); xx=side*(1.48+2.78*u)
        top=3.20+.136*u+.027*np.sin(np.pi*u); bot=2.77+.114*u-.092*np.sin(np.pi*u)
        Z=bot[None]+(top-bot)[None]*np.linspace(0,1,17)[:,None]
        X=np.broadcast_to(xx,Z.shape); Y=clip_y(X,Z,False)-.043
        s.grid(np.stack((X,Y,Z),-1),GRILLE)
        for zz in (bot,top):
            yy=clip_y(xx,zz,False)-.061
            s.tube(np.stack((xx,yy,zz),-1),.043,BLACK)
            s.tube(np.stack((xx,yy-.020,zz+.009),-1),.018,EDGE)
        for k in (0,-1):
            zz=np.linspace(bot[k],top[k],15);xs=np.full_like(zz,xx[k])
            s.tube(np.stack((xs,clip_y(xs,zz,False)-.061,zz),-1),.039,BLACK)
        for ax,R in [(1.89,.18),(2.64,.242),(3.37,.216)]:
            x0=side*ax;z0=2.997+.03*(ax-2)
            y0=clip_y(x0,z0,False)-.104
            slope=(clip_y(x0+.001,z0,False)-clip_y(x0-.001,z0,False))/.002
            with s.at(translate(x0,y0,z0),rot("z",np.degrees(np.arctan(slope))),rot("x",90),scale(1.35,1,1)):
                s.lathe([(0,0),(R*1.05,0),(R*1.08,.031),(R*.99,.061),(R*.77,.068),(R*.60,.027),(R*.31,.018),(0,.020)],LAMP,56)
                s.torus(0,0,.059,R*.96,.014,EDGE)
                s.lathe([(0,.027),(R*.57,.031),(R*.53,.058),(R*.36,.082),(R*.14,.089),(0,.091)],mat("607c7c",.095,.78,3),64)
                for k in range(18):
                    a=k*np.pi/9
                    stripe(s,(R*.78*np.cos(a),R*.78*np.sin(a),.060),(R*.97*np.cos(a+.065),R*.97*np.sin(a+.065),.062),.005,STEEL)
        xx=side*np.linspace(3.82,4.17,16)
        for x0 in xx:
            z0=3.075;y0=clip_y(x0,z0,False)-.092
            stripe(s,(x0,y0,2.926),(x0+side*.053,y0+.013,3.227),.021,AMBER)
        xx=side*np.linspace(1.63,3.92,60);zz=2.748+.11*(abs(xx)-1.63)/2.29
        s.tube(np.stack((xx,clip_y(xx,zz,False)-.117,zz),-1),.014,LAMP)
        # The convex outer cover is a separate transparent lens, layered over the
        # three reflector bowls. Its reflections move independently of the bulbs.
        with s.actor("lampglass"):
            q=np.linspace(0,1,Z.shape[0])[:,None]
            depth=.066+.165*np.sin(q*np.pi)**.6*np.sin(np.pi*u)[None,:]**.34
            s.grid(np.stack((X,clip_y(X,Z,False)-depth,Z),-1),mat("cadbd9",.13,.56,12))
    # Dark glass, sloped windshield and A pillars remain out of focus behind front clip.
    X,Y=np.meshgrid(np.linspace(-3.88,3.88,40),np.linspace(0,1,18))
    glass=mat("344d51",.17,.64,3)
    s.grid(np.stack((X*(1-.16*Y),4.39+1.55*Y,3.84+1.25*Y),-1),glass)
    for sd in (-1,1):
        s.tube([(sd*3.89,4.39,3.85),(sd*3.62,5.19,4.50),(sd*3.26,5.94,5.10)],.093,ENAMEL)
        s.faces([[(sd*3.86,4.40,3.85),(sd*3.26,5.94,5.10),(sd*3.66,6.70,3.88)]],glass)
    s.box(0,6.72,5.095,6.55,1.60,.12,ENAMEL)
    return s

def rail(s,bent=True):
    # Slice the blank at each cross-section *after* punching its holes. The resulting
    # bent top and bottom retain circular holes and continuously varying normals.
    pts=[(-1.65,-.4),(-1.42,-.51),(-.66,-.51),(-.42,-.37),(.70,-.37),(.97,-.49),(1.48,-.49),(1.72,-.27),(1.72,.27),(1.48,.49),(.97,.49),(.67,.37),(-.42,.37),(-.68,.51),(-1.43,.51),(-1.65,.36)]
    poly=Polygon(pts).buffer(.055,quad_segs=6)
    for x,r in [(-1.18,.24),(1.30,.237),(.46,.108)]:poly=poly.difference(Point(x,0).buffer(r,quad_segs=24))
    def height(x,y):
        if not bent:return .055+.028*np.exp(-((x+.07)/.57)**2)
        return .045+.76*(.5+.5*np.tanh((x-.18)*3.4))-.236*np.maximum(x-.51,0)+.12*y*(.5+.5*np.tanh((x-.02)*4))
    # Triangulate each strip to resolve the warped metal. Internal faces are omitted.
    for l,r in zip(np.linspace(-1.75,1.80,65)[:-1],np.linspace(-1.75,1.80,65)[1:]):
        piece=poly.intersection(rect(l,-1,r,1))
        for part in shapely.get_parts(piece):
            if part.geom_type!="Polygon" or part.area<1e-8:continue
            tr=np.array([list(t.exterior.coords)[:3] for t in shapely.constrained_delaunay_triangles(part).geoms])
            x=tr[:,:,0];y=tr[:,:,1];h=height(x,y)
            n=np.stack((-(height(x+.001,y)-height(x-.001,y))/.002,-(height(x,y+.001)-height(x,y-.001))/.002,np.ones_like(x)),-1)
            for z,sg in [(0,-1),(.102,1)]:
                s.mesh(np.stack((x,y,h+z),-1),n*sg,[(0,0)],OLD if bent else SILVER)
    for ring in [poly.exterior,*poly.interiors]:
        pts=np.asarray(ring.coords); high=[];low=[]
        for (x,y),(xx,yy) in zip(pts,pts[1:]):
            count=max(1,math.ceil(np.hypot(xx-x,yy-y)/.055))
            for t in np.arange(count)/count:
                u=x+(xx-x)*t;v=y+(yy-y)*t;h=height(u,v);low.append([u,v,h]);high.append([u,v,h+.102])
        high.append(high[0]);low.append(low[0]);h=np.array(high);l=np.array(low)
        s.faces(np.stack((l[:-1],l[1:],h[1:],l[:-1],h[1:],h[:-1]),1),STEEL)
        s.tube(h,.016,EDGE if not bent else STEEL,8);s.tube(l,.012,STEEL,8)
    for y in (-.24,.24):
        xx=np.linspace(-.68,.87,64);yy=np.full_like(xx,y)
        s.tube(np.stack((xx,yy,height(xx,yy)+.101),-1),.042,STEEL)
    sx,sy=np.meshgrid(np.linspace(-.90,-.28,18),np.linspace(-.076,.076,5))
    with s.actor("die"):
        s.grid(np.stack((sx,sy,height(sx,sy)+.107),-1),mat("ddd7bd",.68,.18,13),"die")
    if bent:
        rng=np.random.default_rng(881)
        for k in range(95):
            x=rng.uniform(-.56,.76);y=rng.uniform(-.31,.31)
            if (x-.46)**2+y*y<.13**2:continue
            xx=x+np.linspace(0,rng.uniform(.02,.22),5)
            yy=y+(xx-x)*rng.uniform(-.65,.22);zz=height(xx,yy)+.105
            s.tube(np.stack((xx,yy,zz),-1),rng.uniform(.002,.005),RUST if k%3 else EDGE,5)
    else:
        with s.at(translate(.01,0,.001)):
            panel(s,-.68,0,.173,.43,.105,PAPER,"railmark")

def parts(clean=False):
    s=Scene("parts");workbench(s,False);s.light=(-.82,-.31,1);s.lightRadius=5;s.center=(0,0,.38)
    if clean:
        for x in (-.80,.70):
            with s.at(translate(x,.18,.075),rot("z",9)):s.plate(roundrect(.42,1.22,.07),0,.455,BLACK)
    with s.at(translate(-.15,.19,.081+(.455 if clean else 0)),rot("z",9)):
        rail(s,not clean)
    if clean:
        x=-.15+1.30*np.cos(np.radians(9));y=.19+1.30*np.sin(np.radians(9))
        washer(s,x,y,.695,.341,.144,EDGE)
        with s.actor("bolt"):bolt(s,x,y,.112,1.22,spin=27)
    else:
        with s.actor("bolt"):
            with s.at(translate(1.28,-.80,.34),rot("z",-49),rot("y",-90)):
                bolt(s,0,0,0,1.27,spin=16)
    washer(s,-.95,-1.12,.081,.29,.145);washer(s,-1.34,-.83,.08,.23,.113,BRASS)
    with s.at(translate(-.1,1.46,.08),rot("z",-5)):
        s.plate(roundrect(5.6,.55,.045).difference(Point(-2.54,0).buffer(.09)),0,.05,STEEL,"scale")
    # Shop rag: a real rippled mesh with folded selvedge, not a backdrop card.
    X,Y=np.meshgrid(np.linspace(-3.45,-1.86,55),np.linspace(-.38,1.67,63))
    zz=.095+.08*(.5+.5*np.sin(X*21+Y*2))**2+.082*np.exp(-((X+2.16+Y*.21)/.19)**2)
    s.grid(np.stack((X+.039*np.sin(Y*10),Y,zz),-1),TOWEL)
    s.tube(np.stack((X[0]+.039*np.sin(Y[0]*10),Y[0],zz[0]),-1),.026,TOWEL,8)
    return s
