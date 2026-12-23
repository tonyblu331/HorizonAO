// API a candidate sees. Every fetch and every write is counted. No other memory survives between pixels.
#pragma once
#include <cmath>
#include <cstdint>
#include <algorithm>
struct V3{float x,y,z;};
static inline V3 operator+(V3 a,V3 b){return{a.x+b.x,a.y+b.y,a.z+b.z};}
static inline V3 operator-(V3 a,V3 b){return{a.x-b.x,a.y-b.y,a.z-b.z};}
static inline V3 operator*(V3 a,float s){return{a.x*s,a.y*s,a.z*s};}
static inline float dot(V3 a,V3 b){return a.x*b.x+a.y*b.y+a.z*b.z;}
static inline V3 cross(V3 a,V3 b){return{a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
static inline V3 norm(V3 a){return a*(1/std::sqrt(std::max(dot(a,a),1e-20f)));}
struct F4{float r=0,g=0,b=0,a=0;};
enum{DEPTH=0,NORMAL=1,TEX0=2};         // DEPTH.r = view distance along -z, 1e9 for sky. NORMAL.rgb = view-space normal.
struct Ctx{                            // read-only view for one frame
  int W,H;float f;                     // full-res size, focal length in pixels. View space: +x right, +y up, camera looks down -z.
  float radius;                        // AO radius in world units (1.0)
  F4 fetch(int tex,int x,int y)const;  // nearest texel, clamped to the texture edge. Costs 1.
  int texW(int tex)const,texH(int tex)const;
  V3 viewPos(float px,float py,float d)const{return{(px+.5f-W*.5f)*d/f,(H*.5f-py-.5f)*d/f,-d};} // px,py in full-res pixel units
  void project(V3 p,float&px,float&py)const{float d=std::max(-p.z,1e-4f);px=p.x/d*f+W*.5f-.5f;py=H*.5f-.5f-p.y/d*f;}
};
struct Pass{
  int kind;      // 0 = per-pixel shader, 1 = line sweep that carries state
  int out;       // TEX0..TEX0+7
  int div;       // output size = full size / div (1,2,4,8)
  int dx,dy;     // line sweeps only: step direction, each -1,0,1
  void(*pixel)(const Ctx&,int x,int y,F4&out);
  void(*sweep)(const Ctx&,int x,int y,float state[64],F4&out); // state is zero at the start of each line
};
extern "C" int passes(const Pass**list); // last pass must write the final AO (0 = dark, 1 = open) to .r at div 1
