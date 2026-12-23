// Push updates: moving triangles write into the stored transport, receivers never ask.
// Each triangle casts its old and new shadow along each ray direction onto each nearby
// static face; only the texels in the difference are written.
// Win condition: per frame, less time than re-tracing the same texels, same answers.
// g++ -O3 -march=native push.cpp -o /tmp/push && /tmp/push      (single thread on purpose)
#define main oracle_main
#include "oracle.cpp"
#undef main
#include <chrono>

struct Face {
  V o, u, v, n;  // corner (lifted off the surface), unit axes
  int w, h;
  size_t first;  // first texel
  V lo, hi;      // reach box: the face grown by the AO radius
  float size;
};

static std::vector<Face> faces(float texel, size_t& texels) {
  std::vector<Tri> t = staticScene();
  std::vector<Face> out;
  texels = 0;
  auto add = [&](V o, V eu, V ev, V n) {
    float lu = std::sqrt(dot(eu, eu)), lv = std::sqrt(dot(ev, ev));
    Face f;
    f.n = n;
    f.u = eu * (1 / lu);
    f.v = ev * (1 / lv);
    f.w = std::max(1, (int)std::lround(lu / texel));
    f.h = std::max(1, (int)std::lround(lv / texel));
    f.size = texel;
    f.o = o + n * 4e-4f;
    f.first = texels;
    texels += (size_t)f.w * f.h;
    V a = o, b = o + eu, c = o + ev, d = o + eu + ev;
    f.lo = vmin(a, vmin(b, vmin(c, d))) - V{1, 1, 1};
    f.hi = vmax(a, vmax(b, vmax(c, d))) + V{1, 1, 1};
    out.push_back(f);
  };
  add({-4.8f, 0, -4.8f}, {9.6f, 0, 0}, {0, 0, 9.6f}, {0, 1, 0});
  for (size_t box = 24 * 24 * 2; box < t.size(); box += 12) {
    V mid{0, 0, 0};
    for (size_t i = box; i < box + 12; i++) mid = mid + (t[i].a + t[i].b + t[i].c) * (1.f / 36);
    for (size_t i = box; i < box + 12; i += 2) {
      V a = t[i].a, b = t[i].b, d = t[i + 1].c;
      V n = norm(cross(b - a, d - a));
      if (dot(n, a - mid) < 0) n = n * -1;
      if (n.y < -.9f) continue;  // undersides
      add(a, b - a, d - a, n);
    }
  }
  return out;
}

struct P2 {
  float x, y;
};

// The part of the triangle within reach along d, cast back onto the face, in texel units.
static int shadow(const Face& f, const Tri& t, V d, float dn, P2* out) {
  V in[8], tmp[8];
  float h[8], th[8];
  int n = 3;
  in[0] = t.a, in[1] = t.b, in[2] = t.c;
  for (int i = 0; i < 3; i++) h[i] = dot(in[i] - f.o, f.n);
  for (int side = 0; side < 2; side++) {
    int m = 0;
    for (int i = 0; i < n; i++) {
      int j = (i + 1) % n;
      float a = side ? dn - h[i] : h[i] - 1e-5f * dn, b = side ? dn - h[j] : h[j] - 1e-5f * dn;
      if (a >= 0) tmp[m] = in[i], th[m++] = h[i];
      if ((a >= 0) != (b >= 0)) {
        float s = a / (a - b);
        tmp[m] = in[i] + (in[j] - in[i]) * s, th[m++] = h[i] + (h[j] - h[i]) * s;
      }
    }
    n = m;
    for (int i = 0; i < n; i++) in[i] = tmp[i], h[i] = th[i];
    if (n < 3) return 0;
  }
  float inv = 1 / f.size;
  for (int i = 0; i < n; i++) {
    V q = in[i] - d * (h[i] / dn) - f.o;
    out[i] = {dot(q, f.u) * inv - .5f, dot(q, f.v) * inv - .5f};  // texel centres on integers
  }
  return n;
}

static bool span(const P2* p, int n, float y, int width, int& a, int& b) {
  float lo = 1e30f, hi = -1e30f;
  for (int i = 0; i < n; i++) {
    P2 s = p[i], e = p[(i + 1) % n];
    if ((s.y <= y) != (e.y <= y)) {
      float x = s.x + (e.x - s.x) * (y - s.y) / (e.y - s.y);
      lo = std::min(lo, x), hi = std::max(hi, x);
    }
  }
  a = std::max(0, (int)std::ceil(std::max(lo, -1.f)));
  b = std::min(width - 1, (int)std::floor(std::min(hi, (float)width)));
  return lo <= hi && a <= b;
}

struct Work {
  double cull = 0, cast = 0, rows = 0, writes = 0;
};

static double now() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

static void experiment(float texel, float speed, const int frames) {
  size_t texels;
  std::vector<Face> fs = faces(texel, texels);
  std::vector<Tri> fixed = staticScene(), moving, previous;
  Bvh sb;
  sb.build(fixed);
  V local[RAYS];
  for (int i = 0; i < RAYS; i++) {
    float u = (i + .5f) / RAYS, phi = 2.3999632f * i, r = std::sqrt(u);
    local[i] = {r * std::cos(phi), r * std::sin(phi), std::sqrt(1 - u)};
  }
  auto ray = [&](const Face& f, int k) { return f.u * local[k].x + f.v * local[k].y + f.n * local[k].z; };
  auto origin = [&](const Face& f, int x, int y) {
    return f.o + f.u * ((x + .5f) * f.size) + f.v * ((y + .5f) * f.size);
  };

  std::vector<uint32_t> fixedMask(texels), pushed(texels);  // pushed: covered by any mover
  std::vector<uint16_t> count(texels * RAYS);
  uint32_t dummy = 0;
  for (const Face& f : fs)
    for (int y = 0; y < f.h; y++)
      for (int x = 0; x < f.w; x++)
        for (int k = 0; k < RAYS; k++)
          if (sb.trace(origin(f, x, y), ray(f, k), 1, dummy) >= 0) fixedMask[f.first + (size_t)y * f.w + x] |= 1u << k;

  Work work;
  auto update = [&](const std::vector<Tri>& olds, const std::vector<Tri>& news) {
    for (size_t i = 0; i < news.size(); i++) {
      const Tri *a = olds.empty() ? nullptr : &olds[i], *b = &news[i];
      if (a && !memcmp(a, b, sizeof(Tri))) continue;
      V lo = vmin(b->a, vmin(b->b, b->c)), hi = vmax(b->a, vmax(b->b, b->c));
      if (a) lo = vmin(lo, vmin(a->a, vmin(a->b, a->c))), hi = vmax(hi, vmax(a->a, vmax(a->b, a->c)));
      for (const Face& f : fs) {
        work.cull++;
        if (lo.x > f.hi.x || hi.x < f.lo.x || lo.y > f.hi.y || hi.y < f.lo.y || lo.z > f.hi.z || hi.z < f.lo.z) continue;
        V mid = (lo + hi) * .5f, half = (hi - lo) * .5f;
        float reach = std::fabs(f.n.x) * half.x + std::fabs(f.n.y) * half.y + std::fabs(f.n.z) * half.z;
        float above = dot(mid - f.o, f.n);
        if (above + reach <= 0 || above - reach >= 1) continue;
        for (int k = 0; k < RAYS; k++) {
          V d = ray(f, k);
          float dn = dot(d, f.n);
          P2 pa[8], pb[8];
          int na = a ? shadow(f, *a, d, dn, pa) : 0, nb = shadow(f, *b, d, dn, pb);
          work.cast++;
          float y0 = 1e30f, y1 = -1e30f;
          for (int j = 0; j < na; j++) y0 = std::min(y0, pa[j].y), y1 = std::max(y1, pa[j].y);
          for (int j = 0; j < nb; j++) y0 = std::min(y0, pb[j].y), y1 = std::max(y1, pb[j].y);
          if (y0 > y1) continue;
          int from = std::max(0, (int)std::ceil(std::max(y0, -1.f)));
          int to = std::min(f.h - 1, (int)std::floor(std::min(y1, (float)f.h)));
          for (int y = from; y <= to; y++) {
            work.rows++;
            int a0 = 0, a1 = -1, b0 = 0, b1 = -1;
            if (!span(pa, na, (float)y, f.w, a0, a1)) a0 = 0, a1 = -1;
            if (!span(pb, nb, (float)y, f.w, b0, b1)) b0 = 0, b1 = -1;
            auto write = [&](int l, int r, int delta) {
              for (int x = l; x <= r; x++) {
                size_t t = f.first + (size_t)y * f.w + x;
                uint16_t& c = count[t * RAYS + k];
                c += delta;
                if (c) pushed[t] |= 1u << k;
                else pushed[t] &= ~(1u << k);
                work.writes++;
              }
            };
            // new minus old adds, old minus new removes
            if (a0 > a1) write(b0, b1, 1);
            else if (b0 > b1) write(a0, a1, -1);
            else {
              write(b0, std::min(b1, a0 - 1), 1);
              write(std::max(b0, a1 + 1), b1, 1);
              write(a0, std::min(a1, b0 - 1), -1);
              write(std::max(a0, b1 + 1), a1, -1);
            }
          }
        }
      }
    }
  };

  std::vector<int> part(160, 8);
  part.push_back(320);
  part.insert(part.end(), 3, 12);
  std::vector<uint32_t> truth(texels), before(texels);
  std::vector<V> lo0, hi0;
  double changed = 0, wrong = 0, rays = 0, pushMs = 0, fullMs = 0, flagMs = 0;
  Work total;
  for (int fr = 0; fr <= frames; fr++) {
    movingScene(moving, .05f * fr * speed);
    double t0 = now();
    work = {};
    update(previous, moving);
    double t1 = now();

    // Pull 1: re-trace every statically clear ray against the movers.
    Bvh db;
    db.build(moving);
    for (const Face& f : fs)
      for (int y = 0; y < f.h; y++)
        for (int x = 0; x < f.w; x++) {
          size_t t = f.first + (size_t)y * f.w + x;
          uint32_t m = 0, w = 0;
          V o = origin(f, x, y);
          for (int k = 0; k < RAYS; k++)
            if (!(fixedMask[t] >> k & 1) && db.trace(o, ray(f, k), 1, w) >= 0) m |= 1u << k;
          truth[t] = m;
        }
    double t2 = now();

    // Pull 2: re-trace only rays that cross a mover's box, old and new together.
    std::vector<V> lo, hi;
    size_t at = 0;
    for (int n : part) {
      V a{1e30f, 1e30f, 1e30f}, b{-1e30f, -1e30f, -1e30f};
      for (int i = 0; i < n; i++, at++)
        for (V p : {moving[at].a, moving[at].b, moving[at].c}) a = vmin(a, p), b = vmax(b, p);
      lo.push_back(a), hi.push_back(b);
    }
    double t3 = now();
    if (fr) {
      for (const Face& f : fs)
        for (int y = 0; y < f.h; y++)
          for (int x = 0; x < f.w; x++) {
            size_t t = f.first + (size_t)y * f.w + x;
            V o = origin(f, x, y);
            V near0{o.x - 1, o.y - 1, o.z - 1}, near1{o.x + 1, o.y + 1, o.z + 1};
            int close[164], nc = 0;
            for (int m = 0; m < 164; m++) {
              V a = vmin(lo[m], lo0[m]), b = vmax(hi[m], hi0[m]);
              if (a.x <= near1.x && b.x >= near0.x && a.y <= near1.y && b.y >= near0.y && a.z <= near1.z && b.z >= near0.z)
                close[nc++] = m;
            }
            if (!nc) continue;
            uint32_t m2 = before[t], w = 0;
            for (int k = 0; k < RAYS; k++) {
              if (fixedMask[t] >> k & 1) continue;
              V d = ray(f, k);
              V inv = {1 / (std::fabs(d.x) < 1e-9f ? 1e-9f : d.x), 1 / (std::fabs(d.y) < 1e-9f ? 1e-9f : d.y),
                       1 / (std::fabs(d.z) < 1e-9f ? 1e-9f : d.z)};
              for (int c = 0; c < nc; c++) {
                int m = close[c];
                Node box{vmin(lo[m], lo0[m]), vmax(hi[m], hi0[m]), 0, 0, 0};
                float enter;
                if (Bvh::box(box, o, inv, 1, enter)) {
                  m2 = db.trace(o, d, 1, w) >= 0 ? m2 | 1u << k : m2 & ~(1u << k);
                  break;
                }
              }
            }
            if (m2 != truth[t]) return (void)(fprintf(stderr, "flagged re-trace missed a change\n"), exit(1));
          }
    }
    double t4 = now();

    for (size_t t = 0; t < texels; t++) {
      uint32_t mine = pushed[t] & ~fixedMask[t];
      if (fr) {
        changed += __builtin_popcount(truth[t] ^ before[t]);
        wrong += __builtin_popcount(mine ^ truth[t]);
        rays += RAYS;
      }
      before[t] = truth[t];
    }
    if (fr) {
      pushMs += t1 - t0;
      fullMs += t2 - t1;
      flagMs += t4 - t2;  // includes the box bounds, t3 is inside
      total.cull += work.cull, total.cast += work.cast, total.rows += work.rows, total.writes += work.writes;
    }
    (void)t3;
    previous = moving;
    lo0 = lo, hi0 = hi;
  }
  double c = changed ? changed : 1;
  printf("| %.4f | %.2f | %zu | %.3f%% | %.1f | %.1f | %.1f | %.0f | %.0f | %.0f | %.4f%% |\n", texel, speed, texels,
         100 * changed / rays, total.cast / c, total.rows / c, total.writes / c, pushMs / frames, fullMs / frames,
         flagMs / frames, 100 * wrong / rays);
  fflush(stdout);
}

int main() {
  printf("| Texel | Speed | Texels | Rays that change | Shadow casts per change | Rows per change | Writes per change | Push ms | Re-trace all ms | Re-trace flagged ms | Push wrong |\n");
  printf("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n");
  for (float speed : {1.f, .25f})
    for (float texel : {.05f, .025f, .0125f}) experiment(texel, speed, 8);
}
