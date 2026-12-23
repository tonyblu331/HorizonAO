// Makes test cases: 3 neighbouring camera views of a random scene, with ray-traced AO (fraction of cosine rays that travel
// `radius` without a hit). usage: scene seed out.bin [rays]
#include "ao.h"
#include <vector>
#include <cstdio>
#include <cstdlib>
#include <random>
struct P{int t;V3 c,h,ax,ay,az;int thin;};             // t 0 = oriented box (half sizes h), 1 = sphere (h.x radius)
std::vector<P> S;
static float hit(const P&p,V3 o,V3 d,float tm){V3 q=o-p.c;
 if(p.t==1){float b=dot(q,d),c=dot(q,q)-p.h.x*p.h.x,D=b*b-c;if(D<0)return 1e9;D=std::sqrt(D);float t=-b-D;if(t>1e-5f&&t<tm)return t;t=-b+D;return t>1e-5f&&t<tm?t:1e9;}
 float O[3]={dot(q,p.ax),dot(q,p.ay),dot(q,p.az)},R[3]={dot(d,p.ax),dot(d,p.ay),dot(d,p.az)},H[3]={p.h.x,p.h.y,p.h.z},a=-1e9,b=1e9;
 for(int i=0;i<3;i++){float v=1/(std::fabs(R[i])<1e-9f?1e-9f:R[i]);float x=(-H[i]-O[i])*v,y=(H[i]-O[i])*v;if(x>y)std::swap(x,y);a=std::max(a,x);b=std::min(b,y);if(a>b)return 1e9;}
 if(a>1e-5f)return a<tm?a:1e9;return b>1e-5f&&b<tm?b:1e9;}
static V3 nrm(const P&p,V3 x){V3 q=x-p.c;if(p.t==1)return norm(q);float a=dot(q,p.ax)/p.h.x,b=dot(q,p.ay)/p.h.y,c=dot(q,p.az)/p.h.z;
 float A=std::fabs(a),B=std::fabs(b),C=std::fabs(c);return A>B&&A>C?p.ax*(a>0?1:-1):B>C?p.ay*(b>0?1:-1):p.az*(c>0?1:-1);}
static float rad(uint32_t i){i=(i<<16)|(i>>16);i=((i&0x55555555)<<1)|((i&0xAAAAAAAA)>>1);i=((i&0x33333333)<<2)|((i&0xCCCCCCCC)>>2);i=((i&0x0F0F0F0F)<<4)|((i&0xF0F0F0F0)>>4);i=((i&0x00FF00FF)<<8)|((i&0xFF00FF00)>>8);return i*2.3283064365386963e-10f;}
int main(int c,char**v){int seed=atoi(v[1]);int rays=c>3?atoi(v[3]):384;std::mt19937 g(seed*7919+13);auto U=[&](float a,float b){return a+(b-a)*(g()/4294967296.0f);};
 auto box=[&](V3 ce,V3 h,float ry,float rx,int thin){float a=cosf(ry),b=sinf(ry),e=cosf(rx),f=sinf(rx);V3 X{a,0,-b},Y{b*f,e,a*f},Z{b*e,-f,a*e};S.push_back({0,ce,h,X,Y,Z,thin});};
 box({0,-.5f,0},{9,.5f,9},0,0,0);box({0,2,-3.6f},{9,3,.3f},0,0,0);if(seed%2)box({-3.4f,2,0},{.3f,3,9},0,0,0);
 int n=9+g()%6;for(int i=0;i<n;i++){float x=U(-2.8,2.8),z=U(-3,1.2),h=U(.12,.8);if(g()%3==0)S.push_back({1,{x,h*U(.7,1),z},{h,h,h},{1,0,0},{0,1,0},{0,0,1},0});else box({x,h,z},{U(.12,.6),h,U(.12,.6)},U(0,3.14),0,0);}
 {float x=U(-1.8,1.8),z=U(-2.4,.4),ry=U(-.7,.7),t=U(-.9,.9);int m=5+g()%4;for(int i=0;i<m;i++)box({x,.25f+i*.2f,z},{.7f,.012f,.09f},ry,t,1);box({x-.72f*cosf(ry),.9f,z+.72f*sinf(ry)},{.03f,.9f,.1f},ry,0,0);}           // louvers
 {float x=U(-2.4,2.4),z=U(-2.2,.9);int m=6+g()%5;for(int i=0;i<m;i++)box({x+i*.16f-.5f,.5f,z+U(-.05,.05)},{.013f,.5f,.013f},U(0,1.5),0,1);box({x,1.f,z},{.8f,.02f,.05f},0,0,1);}                                   // railing
 {float x=U(-2.2,2.2),z=U(-1.6,1);for(int i=0;i<4;i++)box({x,.08f+i*.16f,z-i*.22f},{.5f,.08f,.12f},U(-.02,.02),0,0);}                                                                                    // steps
 int W=384,H=216;float f=W/2/tanf(.5f);V3 eye{U(-1.4,1.4),U(1.1,2.3),U(4,5.2)},at{U(-.4,.4),U(.3,.7),U(-1.2,-.4)},mv=norm({U(-1,1),U(-.4,.4),U(-.6,.6)})*.045f;
 FILE*o=fopen(v[2],"wb");int hd[4]={W,H,3,0};fwrite(hd,4,4,o);fwrite(&f,4,1,o);
 std::vector<float> D(W*H),G(W*H*7);
 for(int k=0;k<3;k++){V3 e=eye+mv*(float)k,F=norm(at-eye),R=norm(cross(F,{0,1,0})),Up=cross(R,F);
  #pragma omp parallel for schedule(dynamic,2)
  for(int y=0;y<H;y++)for(int x=0;x<W;x++){int i=y*W+x;V3 d=R*((x+.5f-W*.5f)/f)+Up*((H*.5f-y-.5f)/f)+F;float il=std::sqrt(dot(d,d));V3 w=d*(1/il);float b=1e9;int id=-1;for(int j=0;j<(int)S.size();j++){float t=hit(S[j],e,w,b);if(t<b){b=t;id=j;}}
   float*q=&G[i*7];if(id<0){D[i]=1e9;for(int z=0;z<7;z++)q[z]=0;q[3]=1;q[6]=-1;continue;}
   V3 X=e+w*b,N=nrm(S[id],X);if(dot(N,w)>0)N=N*-1;D[i]=b/il;V3 T=norm(std::fabs(N.y)<.9f?cross(N,{0,1,0}):cross(N,{1,0,0})),B=cross(N,T);V3 O=X+N*.0004f;
   uint32_t s=(x*73856093u)^(y*19349663u);s^=s>>13;s*=0x5bd1e995;s^=s>>15;float r0=(s&0xffff)/65536.f,r1=(s>>16)/65536.f;int op=0;
   // only primitives near the point can block within radius 1
   int near[256],nn=0;for(int j=0;j<(int)S.size();j++){const P&p=S[j];V3 m=X-p.c;float r;if(p.t==1)r=std::sqrt(dot(m,m))-p.h.x;else{float ax=std::max(std::fabs(dot(m,p.ax))-p.h.x,0.f),ay=std::max(std::fabs(dot(m,p.ay))-p.h.y,0.f),az=std::max(std::fabs(dot(m,p.az))-p.h.z,0.f);r=std::sqrt(ax*ax+ay*ay+az*az);}if(r<1)near[nn++]=j;}
   for(int a=0;a<rays;a++){float u=(a+.5f)/rays+r0,h=rad(a)+r1;u-=floorf(u);h-=floorf(h);float rr=std::sqrt(u),ph=6.2831853f*h;V3 dd=T*(rr*cosf(ph))+B*(rr*sinf(ph))+N*std::sqrt(1-u);bool bl=false;for(int j=0;j<nn&&!bl;j++)bl=hit(S[near[j]],O,dd,1.f)<1e8;op+=!bl;}
   int th=S[id].thin;for(int j=0;j<nn&&!th;j++)if(S[near[j]].thin){V3 m=X-S[near[j]].c;const P&p=S[near[j]];float ax=std::max(std::fabs(dot(m,p.ax))-p.h.x,0.f),ay=std::max(std::fabs(dot(m,p.ay))-p.h.y,0.f),az=std::max(std::fabs(dot(m,p.az))-p.h.z,0.f);if(ax*ax+ay*ay+az*az<.09f)th=1;}
   q[0]=dot(N,R);q[1]=dot(N,Up);q[2]=-dot(N,F);q[3]=(float)op/rays;q[4]=th;q[5]=0;q[6]=id;}
  float cam[12]={e.x,e.y,e.z,R.x,R.y,R.z,Up.x,Up.y,Up.z,F.x,F.y,F.z};fwrite(cam,4,12,o);fwrite(D.data(),4,W*H,o);fwrite(G.data(),4,W*H*7,o);}
 fclose(o);}
