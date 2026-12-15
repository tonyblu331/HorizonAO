// One finite segment bundle per 4x4 patch and disk direction.
// Enclose deviations componentwise at both endpoints. Convexity makes
// those bounds valid along the entire segment, including differing normals.
#include <algorithm>
#include <cmath>
extern "C" void classify(int groups, const float* origins, const float* dirs,
                         const float* boxes, const unsigned char* solid, int count, signed char* result){
  for(int i=0;i<groups;i++){
    double p[3],d[3],pad[3];
    for(int k=0;k<3;k++){
      double lo=1e10,hi=-1e10,lo1=1e10,hi1=-1e10;
      for(int l=0;l<16;l++){
        int j=(i*16+l)*3+k;
        double a=origins[j],b=a+dirs[j];
        lo=std::min(lo,a);hi=std::max(hi,a);
        lo1=std::min(lo1,b);hi1=std::max(hi1,b);
      }
      p[k]=(lo+hi)*.5;d[k]=(lo1+hi1)*.5-p[k];
      pad[k]=std::max(hi-lo,hi1-lo1)*.5+1e-5;
    }
    result[i]=0;
    for(int j=0;j<count;j++){
      const float* box=boxes+6*j;
      auto overlaps=[&](int sign){
        double a=0,b=1;
        for(int k=0;k<3;k++){
          double lo=box[k]-sign*pad[k]-p[k],hi=box[k+3]+sign*pad[k]-p[k];
          if(lo>hi)return false;
          if(std::abs(d[k])<1e-14){if(lo>0||hi<0)return false;continue;}
          lo/=d[k];hi/=d[k];
          if(lo>hi)std::swap(lo,hi);
          a=std::max(a,lo);b=std::min(b,hi);
          if(a>b)return false;
        }
        return true;
      };
      if(!overlaps(1))continue;
      result[i]=-1;
      // Rotated or curved shapes have outer bounds only. For solid boxes prove
      // all origins exterior before using the shrunken box for blockage.
      if(!solid[j])continue;
      bool outside=false;
      for(int k=0;k<3;k++)outside|=p[k]+pad[k]<box[k]||p[k]-pad[k]>box[k+3];
      if(outside&&overlaps(-1)){result[i]=1;break;}
    }
  }
}
