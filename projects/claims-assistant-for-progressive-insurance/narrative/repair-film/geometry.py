"""Metric mesh construction for the repair miniature. Z is up; a unit is a decimeter."""
from collections import defaultdict
from contextlib import contextmanager
import math

import numpy as np
import shapely
from shapely.geometry import Polygon, Point, box as rect
from shapely.geometry.polygon import orient

def unit(v):
    a=np.asarray(v,dtype=float)
    return a/max(1e-12,np.linalg.norm(a))

def translate(x=0,y=0,z=0):
    a=np.eye(4); a[:3,3]=(x,y,z); return a

def rot(axis,deg):
    a=np.eye(4); i,j={"x":(1,2),"y":(2,0),"z":(0,1)}[axis]
    c=math.cos(math.radians(deg)); s=math.sin(math.radians(deg))
    a[i,i]=a[j,j]=c; a[i,j]=-s; a[j,i]=s
    return a

def scale(x,y=None,z=None):
    return np.diag((x,x if y is None else y,x if z is None else z,1))

def color(value):
    return tuple(int(value[i:i+2],16)/255 for i in (0,2,4))

def mat(h, rough=.45, metallic=0, mode=0):
    return (*color(h),rough,metallic,mode)

def roundrect(w,h,r):
    return rect(-w/2+r,-h/2+r,w/2-r,h/2-r).buffer(r,quad_segs=8)

class Scene:
    def __init__(self, kind):
        self.kind=kind; self.mat=np.eye(4); self.group="fixed"
        self.parts=defaultdict(list)
    @contextmanager
    def at(self,*m):
        old=self.mat
        for a in m: self.mat=self.mat@a
        yield
        self.mat=old
    @contextmanager
    def actor(self, name):
        old=self.group; self.group=name
        yield
        self.group=old
    def mesh(self,p,n,uv,material,tex="plain"):
        p=np.asarray(p,dtype=float).reshape(-1,3); n=np.asarray(n,dtype=float).reshape(-1,3)
        world=p@self.mat[:3,:3].T+self.mat[:3,3]
        normal=n@np.linalg.inv(self.mat[:3,:3]); normal/=np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1e-12)
        uv=np.asarray(uv,dtype=float).reshape(-1,2)
        if len(uv)==1: uv=np.broadcast_to(uv,(len(p),2))
        data=np.column_stack((world,normal,uv,np.broadcast_to(material,(len(p),6))))
        self.parts[(self.group,tex)].append(np.ascontiguousarray(data,np.float32))
    def faces(self, tris, m, tex="plain", uv=None):
        p=np.asarray(tris).reshape(-1,3,3)
        n=np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0])
        self.mesh(p,np.repeat(n,3,axis=0),[(0,0)] if uv is None else uv,m,tex)
    def grid(self, xyz, m, tex="plain", flipped=False):
        a=np.array(xyz); ny,nx=a.shape[:2]
        n=np.cross(np.gradient(a,axis=1),np.gradient(a,axis=0))
        if flipped: n*=-1
        yy,xx=np.mgrid[:ny,:nx]
        uv=np.stack((xx/(nx-1),yy/(ny-1)),-1)
        k=np.array([0,1,nx+1,0,nx+1,nx])
        idx=(yy[:-1,:-1]*nx+xx[:-1,:-1])[...,None]+k
        self.mesh(a.reshape(-1,3)[idx],n.reshape(-1,3)[idx],uv.reshape(-1,2)[idx],m,tex)
    def plate(self,poly,z,h,m,tex="plain",warp=None):
        poly=orient(poly,sign=1.)
        a,b,c,d=poly.bounds
        tris=np.array([list(t.exterior.coords)[:3] for t in shapely.constrained_delaunay_triangles(poly).geoms])
        if not len(tris): return
        def pts(t,off):
            x=t[...,0]; y=t[...,1]; zz=np.broadcast_to(z+off,x.shape)
            if warp: zz=zz+warp(x,y)
            return np.stack((x,y,zz),-1)
        p=pts(tris,h)
        n=np.zeros_like(p); n[:,:,2]=1
        if warp:
            e=.0001; n[:,:,0]=-(warp(tris[:,:,0]+e,tris[:,:,1])-warp(tris[:,:,0]-e,tris[:,:,1]))/(2*e)
            n[:,:,1]=-(warp(tris[:,:,0],tris[:,:,1]+e)-warp(tris[:,:,0],tris[:,:,1]-e))/(2*e)
        uv=(tris-[a,b])/[max(.0001,c-a),max(.0001,d-b)]
        self.mesh(p,n,uv,m,tex)
        self.mesh(pts(tris,0),-n,uv,m)
        for ring in [poly.exterior,*poly.interiors]:
            line=np.array(ring.coords)
            lo=pts(line,0); hi=pts(line,h)
            p=np.stack([lo[:-1],lo[1:],hi[1:],lo[:-1],hi[1:],hi[:-1]],1)
            self.faces(p,m)
    def box(self,x,y,z,w,d,h,m):
        p=np.array([[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]])*[w/2,d/2,h/2]+[x,y,z]
        idx=[[0,2,1,0,3,2],[4,5,6,4,6,7],[0,1,5,0,5,4],[1,2,6,1,6,5],[2,3,7,2,7,6],[3,0,4,3,4,7]]
        self.faces(p[idx],m)
    def lathe(self,profile,m,n=80,flat=False):
        # Profile runs bottom to top; each consecutive pair has its own bevel normal.
        aa=np.arange(n+1)*2*np.pi/n
        co=np.cos(aa); si=np.sin(aa)
        for (r,z),(rr,zz) in zip(profile,profile[1:]):
            low=np.stack((r*co,r*si,np.full(n+1,z)),-1); high=np.stack((rr*co,rr*si,np.full(n+1,zz)),-1)
            p=np.stack((low[:-1],low[1:],high[1:],low[:-1],high[1:],high[:-1]),1)
            if flat:
                self.faces(p,m);continue
            nv=np.stack((co*(zz-z),si*(zz-z),np.full(n+1,r-rr)),-1)
            ns=np.stack((nv[:-1],nv[1:],nv[1:],nv[:-1],nv[1:],nv[:-1]),1)
            self.mesh(p,ns,[(0,0)],m)
    def tube(self, path, r, m, n=10):
        path=np.array(path,dtype=float)
        tg=np.gradient(path,axis=0); tg/=np.maximum(1e-9,np.linalg.norm(tg,axis=1,keepdims=True))
        ref=np.array((0,0,1)) if np.max(abs(tg[:,2]))<.98 else np.array((0,1,0))
        u=np.cross(tg,ref); u/=np.maximum(1e-9,np.linalg.norm(u,axis=1,keepdims=True)); v=np.cross(tg,u)
        ang=np.linspace(0,2*np.pi,n+1)
        normals=u[:,None]*np.cos(ang)[None,:,None]+v[:,None]*np.sin(ang)[None,:,None]
        pts=path[:,None]+normals*r
        y,x=np.mgrid[:len(path)-1,:n]
        idx=(y*(n+1)+x)[...,None]+np.array((0,1,n+2,0,n+2,n+1))
        self.mesh(pts.reshape(-1,3)[idx],normals.reshape(-1,3)[idx],[(0,0)],m)
    def torus(self,x,y,z,R,r,m,n=90):
        a=np.linspace(0,2*np.pi,n+1)
        self.tube(np.stack((x+R*np.cos(a),y+R*np.sin(a),np.full_like(a,z)),-1),r,m,12)

INK=mat("1c3032",.57)
SILVER=mat("b9c6c4",.27,.88,1)
STEEL=mat("698183",.42,.79,1)
EDGE=mat("cad1cd",.26,.84,1)
BLACK=mat("242a29",.76,.08,2)
PAINT=mat("0d6874",.24,.57,3)
BRASS=mat("b88a47",.33,.79,1)
WOOD=mat("9a6746",.60,.0,4)
CREAM=mat("f7ead3",.83,0,5)
PAPER=mat("ffffff",.88,0,5)
