// How much of AO transport is new each frame? Fixed points on static surfaces,
// the same 32 rays every frame, so every change comes from geometry that moved.
// g++ -O3 -march=native -fopenmp innovation.cpp -o /tmp/innovation && /tmp/innovation
#define main oracle_main
#include "oracle.cpp"
#undef main

int main() {
  std::vector<Tri> fixed = staticScene(), moving;
  Bvh sb;
  sb.build(fixed);
  struct Recv {
    V o, n;
  };
  std::vector<Recv> recv;
  {  // surface points seen by the frame-0 camera
    movingScene(moving, 0);
    V eye{.9f, 1.7f, 2.9f}, at{-.1f, .4f, -.6f};
    V fw = norm(at - eye), right = norm(cross(fw, {0, 1, 0})), up = cross(right, fw);
    const float focal = W * .5f / std::tan(.55f);
    for (int i = 0; i < N; i++) {
      V d = norm(right * ((i % W + .5f - W * .5f) / focal) + up * ((H * .5f - i / W - .5f) / focal) + fw);
      uint32_t w = 0;
      float t = 1e30f;
      int a = sb.trace(eye, d, 100, w, true, &t);
      if (a < 0) continue;
      V n = norm(cross(fixed[a].b - fixed[a].a, fixed[a].c - fixed[a].a));
      if (dot(n, d) > 0) n = n * -1;
      recv.push_back({eye + d * t + n * 4e-4f, n});
    }
  }
  V local[RAYS];
  for (int i = 0; i < RAYS; i++) {
    float u = (i + .5f) / RAYS, phi = 2.3999632f * i, r = std::sqrt(u);
    local[i] = {r * std::cos(phi), r * std::sin(phi), std::sqrt(1 - u)};
  }
  // Triangles per mover, in movingScene order: 160 blades, 1 tube, 3 blocks.
  std::vector<int> part(160, 8);
  part.push_back(320);
  part.insert(part.end(), 3, 12);

  const size_t R = recv.size();
  printf("%zu fixed receivers, %d rays each, %d frames\n\n", R, RAYS, FRAMES);
  printf("| Speed | Rays that flip | Points with any flip | Points whose AO moves >= 2/32 | Rays flagged by mover boxes | Flagged rays that flipped | Bits per point (independent-flip bound) |\n");
  printf("| ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n");
  for (float speed : {1.f, .25f, 0.f}) {
    std::vector<uint32_t> before(R, 0);
    std::vector<V> lo0, hi0;
    double flips = 0, any = 0, visible = 0, flagged = 0, total = 0, missed = 0;
    for (int f = 0; f < FRAMES; f++) {
      movingScene(moving, .05f * f * speed);
      Bvh db;
      db.build(moving);
      std::vector<V> lo, hi;
      size_t at = 0;
      for (int count : part) {
        V a{1e30f, 1e30f, 1e30f}, b{-1e30f, -1e30f, -1e30f};
        for (int i = 0; i < count; i++, at++)
          for (V p : {moving[at].a, moving[at].b, moving[at].c}) a = vmin(a, p), b = vmax(b, p);
        lo.push_back(a);
        hi.push_back(b);
      }
      if (at != moving.size()) return fprintf(stderr, "mover layout changed\n"), 1;
#pragma omp parallel for schedule(dynamic, 64) reduction(+ : flips, any, visible, flagged, total, missed)
      for (size_t i = 0; i < R; i++) {
        V n = recv[i].n, o = recv[i].o;
        float sg = std::copysign(1.f, n.z), a = -1 / (sg + n.z), c = n.x * n.y * a;
        V t{1 + sg * n.x * n.x * a, sg * c, -sg * n.x}, bt{c, sg + n.y * n.y * a, -n.y};
        uint32_t mask = 0, flag = 0, w = 0;
        for (int k = 0; k < RAYS; k++) {
          V d = t * local[k].x + bt * local[k].y + n * local[k].z;
          if (sb.trace(o, d, 1, w) >= 0 || db.trace(o, d, 1, w) >= 0) mask |= 1u << k;
          if (!f) continue;
          V inv = {1 / (std::fabs(d.x) < 1e-9f ? 1e-9f : d.x), 1 / (std::fabs(d.y) < 1e-9f ? 1e-9f : d.y),
                   1 / (std::fabs(d.z) < 1e-9f ? 1e-9f : d.z)};
          // Did the ray pass through any mover's box, old and new positions together?
          for (size_t m = 0; m < lo.size(); m++) {
            Node box{vmin(lo[m], lo0[m]), vmax(hi[m], hi0[m]), 0, 0, 0};
            float enter;
            if (Bvh::box(box, o, inv, 1, enter)) {
              flag |= 1u << k;
              break;
            }
          }
        }
        if (f) {
          uint32_t diff = mask ^ before[i];
          total += RAYS;
          flips += __builtin_popcount(diff);
          missed += __builtin_popcount(diff & ~flag);
          flagged += __builtin_popcount(flag);
          any += diff != 0;
          visible += std::abs(__builtin_popcount(mask) - __builtin_popcount(before[i])) >= 2;
        }
        before[i] = mask;
      }
      lo0 = lo;
      hi0 = hi;
    }
    double p = flips / total, bits = p > 0 ? RAYS * (-p * std::log2(p) - (1 - p) * std::log2(1 - p)) : 0;
    if (missed != 0) return fprintf(stderr, "a ray flipped without touching a mover box\n"), 1;
    double points = total / RAYS;
    printf("| %.2f | %.3f%% | %.2f%% | %.2f%% | %.2f%% | %.2f%% | %.3f |\n", speed, 100 * p, 100 * any / points,
           100 * visible / points, 100 * flagged / total, flagged ? 100 * flips / flagged : 0, bits);
  }
}
