// usage: judge candidate.so case.bin...   Runs each pass, counts every fetch and write, scores against ray tracing.
#include "ao.h"
#include <vector>
#include <cstdio>
#include <cstdlib>
#include <dlfcn.h>
#include <cstring>
#include <string>
struct Tex{int w=0,h=0;std::vector<F4> d;};static Tex T[10];static uint64_t rd=0,wr=0,st=0;
F4 Ctx::fetch(int t,int x,int y)const{rd++;Tex&a=T[t];if(t<0||t>9||!a.w){fprintf(stderr,"fetch from empty texture %d\n",t);exit(3);}x=std::min(std::max(x,0),a.w-1);y=std::min(std::max(y,0),a.h-1);return a.d[y*a.w+x];}
int Ctx::texW(int t)const{return T[t].w;}int Ctx::texH(int t)const{return T[t].h;}
struct Fr{float cam[12];std::vector<float> D,G,A;};
static V3 vp(const float*c,int k){return{c[k*3],c[k*3+1],c[k*3+2]};}
int main(int ac,char**av){
 double se=0,sn=0,te=0,tn=0,me=0,mn=0,ed=0,en=0,full=0;double worst=0;full=1;
 for(int a=2;a<ac;a++){FILE*f=fopen(av[a],"rb");int hd[4];float foc;if(!f||fread(hd,4,4,f)!=4||fread(&foc,4,1,f)!=1)return 4;int W=hd[0],H=hd[1];std::vector<Fr> F(hd[2]);double cs=0,cn=0;std::string rn=std::string(av[1])+"."+std::string(av[a]).substr(std::string(av[a]).rfind('/')+1);rn.resize(rn.size()-4);FILE*R=fopen(rn.c_str(),"rb");if(!R)return 7;
  for(auto&q:F){q.D.resize(W*H);q.G.resize(W*H*7);q.A.resize(W*H);if(fread(q.cam,4,12,f)!=12||fread(q.D.data(),4,W*H,f)!=(size_t)W*H||fread(q.G.data(),4,W*H*7,f)!=(size_t)W*H*7)return 4;
   if(fread(q.A.data(),4,W*H,R)!=(size_t)W*H)return 6;}
  fclose(R);fclose(f);
  for(auto&q:F)for(int y=0;y<H;y++)for(int x=0;x<W;x++){int i=y*W+x;const float*g=&q.G[i*7];if(g[6]<0)continue;float A=q.A[i];if(!(A>-1&&A<3))A=3;double e=A-g[3];se+=e*e;sn++;cs+=e*e;cn++;if(g[4]>0){te+=e*e;tn++;}
    bool eg=false;for(int k=0;k<4&&!eg;k++){int u=x+(k==0)-(k==1),v=y+(k==2)-(k==3);if(u>=0&&v>=0&&u<W&&v<H)eg=std::fabs(q.D[v*W+u]-q.D[i])>.12f;}if(eg){ed+=e*e;en++;}}
  worst=std::max(worst,std::sqrt(cs/cn));
  for(size_t k=1;k<F.size();k++){Fr&p=F[k-1],&q=F[k];V3 e0=vp(p.cam,0),R=vp(p.cam,1),U=vp(p.cam,2),Z=vp(p.cam,3),e1=vp(q.cam,0);
   for(int y=0;y<H;y++)for(int x=0;x<W;x++){int i=y*W+x;const float*g=&q.G[i*7];if(g[6]<0)continue;float d=q.D[i];V3 X=e1+R*((x+.5f-W*.5f)*d/foc)+U*((H*.5f-y-.5f)*d/foc)+Z*d,m=X-e0;float dz=dot(m,Z);int u=(int)floorf(dot(m,R)/dz*foc+W*.5f),v=(int)floorf(H*.5f-dot(m,U)/dz*foc);if(u<0||v<0||u>=W||v>=H)continue;int j=v*W+u;const float*r=&p.G[j*7];
    if(r[6]!=g[6]||std::fabs(p.D[j]-dz)>.02f||r[0]*g[0]+r[1]*g[1]+r[2]*g[2]<.99f)continue;double dd=(q.A[i]-g[3])-(p.A[j]-r[3]);me+=dd*dd;mn++;}}}
 printf("{\"cost\":%.2f,\"reads\":%.2f,\"writes\":%.2f,\"sweep_steps\":%.2f,\"rmse\":%.4f,\"thin\":%.4f,\"edge\":%.4f,\"motion\":%.4f,\"worst\":%.4f}\n",(rd+wr+4.0*st)/full,rd/full,wr/full,st/full,std::sqrt(se/sn),std::sqrt(te/tn),std::sqrt(ed/en),std::sqrt(me/mn),worst);}
