// Push updates: moving triangles write into the stored transport, receivers never ask.
// Each triangle casts its old and new shadow along each ray direction onto each nearby
// static face; only the texels in the difference are written.
// Win condition: per frame, less time than re-tracing the same texels, same answers.
// g++ -O3 -march=native push.cpp -o /tmp/push && /tmp/push      (single thread on purpose)
#define main oracle_main
#include "oracle.cpp"
#undef main
#include <chrono>
#include <string>
#include <immintrin.h>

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

// ---- outline casting: one union shadow per moving object ----

// Triangles per mover, in movingScene order: 160 blades, 1 tube, 3 blocks.
static std::vector<int> movers() {
  std::vector<int> part(160, 8);
  part.push_back(320);
  part.insert(part.end(), 3, 12);
  return part;
}

struct Mesh {
  int first, count;                     // triangles
  std::vector<int> corner;              // welded vertex id of each triangle corner
  std::vector<int> source;              // corner to read each welded vertex from
  struct Edge {
    int a, b;
    std::vector<std::pair<int, int>> use;  // triangle, +1 if it runs a -> b
  };
  std::vector<Edge> edges;
};

static V vertex(const std::vector<Tri>& t, int first, int corner) {
  const Tri& k = t[first + corner / 3];
  return corner % 3 == 0 ? k.a : corner % 3 == 1 ? k.b : k.c;
}

static std::vector<Mesh> weld() {
  std::vector<Tri> t;
  movingScene(t, 1.7f);
  std::vector<Mesh> out;
  int first = 0;
  for (int count : movers()) {
    Mesh m;
    m.first = first, m.count = count;
    for (int c = 0; c < count * 3; c++) {
      V p = vertex(t, first, c);
      int id = -1;
      for (size_t i = 0; i < m.source.size(); i++) {
        V d = vertex(t, first, m.source[i]) - p;
        if (dot(d, d) < 1e-10f) {
          id = (int)i;
          break;
        }
      }
      if (id < 0) id = (int)m.source.size(), m.source.push_back(c);
      m.corner.push_back(id);
    }
    for (int i = 0; i < count; i++)
      for (int e = 0; e < 3; e++) {
        int a = m.corner[i * 3 + e], b = m.corner[i * 3 + (e + 1) % 3], sign = 1;
        if (a == b) continue;
        if (a > b) std::swap(a, b), sign = -1;
        size_t j = 0;
        while (j < m.edges.size() && (m.edges[j].a != a || m.edges[j].b != b)) j++;
        if (j == m.edges.size()) m.edges.push_back({a, b, {}});
        m.edges[j].use.push_back({i, sign});
      }
    out.push_back(std::move(m));
    first += count;
  }
  return out;
}

struct Ev {
  float x;
  int16_t weight, fresh;
};

static double now() {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

enum Mode { TRIANGLE, OUTLINE, PATCH };

// One frame's stored result per texel: rays blocked by static geometry, and by movers.
struct Kept {
  std::vector<uint32_t> fixed;
  std::vector<std::vector<uint32_t>> moving;
};

static void experiment(float texel, float speed, const int frames, Mode mode, Kept* keep = nullptr) {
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
  std::vector<uint16_t> count(mode == TRIANGLE ? texels * RAYS : 0);
  std::vector<uint8_t> small(mode == TRIANGLE ? 0 : texels * RAYS);  // movers covering, at most 164
  const std::vector<Mesh> meshes = weld();
  int tallest = 0;
  for (const Face& f : fs) tallest = std::max(tallest, f.h);
  std::vector<std::vector<Ev>> rows(tallest);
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

  auto updateOutline = [&](const std::vector<Tri>& olds, const std::vector<Tri>& news) {
    std::vector<V> cast;
    std::vector<P2> flat;
    std::vector<float> height;
    std::vector<int8_t> facing;
    for (const Mesh& m : meshes) {
      const bool had = !olds.empty();
      if (had && !memcmp(&olds[m.first], &news[m.first], sizeof(Tri) * m.count)) continue;
      V lo{1e30f, 1e30f, 1e30f}, hi{-1e30f, -1e30f, -1e30f};
      for (const std::vector<Tri>* s : {had ? &olds : &news, &news})
        for (int c = 0; c < m.count * 3; c++) lo = vmin(lo, vertex(*s, m.first, c)), hi = vmax(hi, vertex(*s, m.first, c));
      for (const Face& f : fs) {
        work.cull++;
        if (lo.x > f.hi.x || hi.x < f.lo.x || lo.y > f.hi.y || hi.y < f.lo.y || lo.z > f.hi.z || hi.z < f.lo.z) continue;
        V mid = (lo + hi) * .5f, half = (hi - lo) * .5f;
        float reach = std::fabs(f.n.x) * half.x + std::fabs(f.n.y) * half.y + std::fabs(f.n.z) * half.z;
        float above = dot(mid - f.o, f.n);
        if (above + reach <= 0 || above - reach >= 1) continue;
        for (int k = 0; k < RAYS; k++) {
          V d = ray(f, k);
          float dn = dot(d, f.n), inv = 1 / f.size;
          auto project = [&](V p, float h) {
            V q = p - d * (h / dn) - f.o;
            return P2{dot(q, f.u) * inv - .5f, dot(q, f.v) * inv - .5f};
          };
          // Skip a direction whose shadow of the object's box misses the face.
          float x0 = 1e30f, x1 = -1e30f, y0 = 1e30f, y1 = -1e30f;
          for (int c = 0; c < 8; c++) {
            V p{c & 1 ? hi.x : lo.x, c & 2 ? hi.y : lo.y, c & 4 ? hi.z : lo.z};
            P2 q = project(p, dot(p - f.o, f.n));
            x0 = std::min(x0, q.x), x1 = std::max(x1, q.x), y0 = std::min(y0, q.y), y1 = std::max(y1, q.y);
          }
          if (x1 < 0 || y1 < 0 || x0 > f.w - 1 || y0 > f.h - 1) continue;

          int from = f.h, to = -1;
          auto edge = [&](P2 s, P2 e, int weight, int fresh) {
            if (s.y == e.y) return;
            float a = std::min(s.y, e.y), b = std::max(s.y, e.y);
            int first = std::max(0, (int)std::ceil(std::max(a, -1.f)));
            int last = std::min(f.h - 1, (int)std::ceil(std::min(b, (float)f.h)) - 1);
            for (int y = first; y <= last; y++) {
              float x = s.x + (e.x - s.x) * (y - s.y) / (e.y - s.y);
              rows[y].push_back({x, (int16_t)(s.y < e.y ? weight : -weight), (int16_t)fresh});
              from = std::min(from, y), to = std::max(to, y);
              work.rows++;
            }
          };
          for (int fresh = had ? 0 : 1; fresh < 2; fresh++) {
            const std::vector<Tri>& s = fresh ? news : olds;
            cast.resize(m.source.size()), height.resize(m.source.size()), flat.resize(m.source.size());
            bool inside = true;
            for (size_t i = 0; i < m.source.size(); i++) {
              cast[i] = vertex(s, m.first, m.source[i]);
              height[i] = dot(cast[i] - f.o, f.n);
              inside &= height[i] >= 1e-5f * dn && height[i] <= dn;
            }
            if (inside) {
              // Whole object in reach: cast the silhouette only.
              for (size_t i = 0; i < m.source.size(); i++) flat[i] = project(cast[i], height[i]);
              facing.resize(m.count);
              for (int i = 0; i < m.count; i++) {
                V a = cast[m.corner[i * 3]], b = cast[m.corner[i * 3 + 1]], c = cast[m.corner[i * 3 + 2]];
                float side = dot(cross(b - a, c - a), d);
                facing[i] = side > 0 ? 1 : side < 0 ? -1 : 0;
              }
              for (const Mesh::Edge& e : m.edges) {
                int weight = 0;
                for (auto& u : e.use) weight += u.second * facing[u.first];
                if (weight) edge(flat[e.a], flat[e.b], weight, fresh), work.cast++;
              }
            } else {
              // Partly out of reach: clip each triangle and union the pieces.
              for (int i = 0; i < m.count; i++) {
                P2 p[8];
                int n = shadow(f, s[m.first + i], d, dn, p);
                float area = 0;
                for (int j = 0; j < n; j++) area += p[j].x * p[(j + 1) % n].y - p[(j + 1) % n].x * p[j].y;
                if (area == 0) continue;
                for (int j = 0; j < n; j++) edge(p[j], p[(j + 1) % n], area > 0 ? 1 : -1, fresh), work.cast++;
              }
            }
          }
          for (int y = from; y <= to; y++) {
            std::vector<Ev>& ev = rows[y];
            std::sort(ev.begin(), ev.end(), [](const Ev& a, const Ev& b) { return a.x < b.x; });
            int was = 0, is = 0;
            for (size_t i = 0; i + 1 < ev.size(); i++) {
              (ev[i].fresh ? is : was) += ev[i].weight;
              if ((is != 0) == (was != 0)) continue;
              int l = std::max(0, (int)std::ceil(std::max(ev[i].x, -1.f)));
              int r = std::min(f.w - 1, (int)std::ceil(std::min(ev[i + 1].x, (float)f.w)) - 1);
              for (int x = l; x <= r; x++) {
                size_t t = f.first + (size_t)y * f.w + x;
                uint8_t& c = small[t * RAYS + k];
                c += is != 0 ? 1 : -1;
                if (c) pushed[t] |= 1u << k;
                else pushed[t] &= ~(1u << k);
                work.writes++;
              }
            }
            ev.clear();
          }
        }
      }
    }
  };

  // Patch casting: view each mover once from the patch centre, all 32 directions at once.
  std::vector<uint32_t> seen(mode == PATCH ? texels * meshes.size() : 0);  // last mask per patch and mover
  std::vector<std::vector<float>> dirs(fs.size(), std::vector<float>(96));
  for (size_t s = 0; s < fs.size(); s++)
    for (int k = 0; k < RAYS; k++) {
      V d = ray(fs[s], k);
      dirs[s][k] = d.x, dirs[s][32 + k] = d.y, dirs[s][64 + k] = d.z;
    }
  auto view = [&](const std::vector<V>& point, const Mesh& m, V o, float above, const float* dir) {
    uint32_t mask = 0;
    for (int i = 0; i < m.count; i++) {
      V a = point[m.corner[i * 3]] - o, b = point[m.corner[i * 3 + 1]] - o, c = point[m.corner[i * 3 + 2]] - o;
      V n0 = cross(a, b), n1 = cross(b, c), n2 = cross(c, a);
      float det = dot(a, n1);
      if (det == 0) continue;
      float flip = det < 0 ? -1.f : 1.f;
      n0 = n0 * flip, n1 = n1 * flip, n2 = n2 * flip, det *= flip;
      work.cast++;
      for (int k = 0; k < RAYS; k += 8) {
        __m256 x = _mm256_loadu_ps(dir + k), y = _mm256_loadu_ps(dir + 32 + k), z = _mm256_loadu_ps(dir + 64 + k);
        auto along = [&](V n) {
          return _mm256_fmadd_ps(_mm256_set1_ps(n.x), x,
                                 _mm256_fmadd_ps(_mm256_set1_ps(n.y), y, _mm256_mul_ps(_mm256_set1_ps(n.z), z)));
        };
        __m256 s0 = along(n0), s1 = along(n1), s2 = along(n2), zero = _mm256_setzero_ps();
        __m256 sum = _mm256_add_ps(s0, _mm256_add_ps(s1, s2)), det8 = _mm256_set1_ps(det);
        __m256 in = _mm256_and_ps(_mm256_cmp_ps(s0, zero, _CMP_GE_OQ), _mm256_cmp_ps(s1, zero, _CMP_GE_OQ));
        in = _mm256_and_ps(in, _mm256_cmp_ps(s2, zero, _CMP_GE_OQ));
        // hit distance is det / sum, which must lie in (1e-5, 1)
        in = _mm256_and_ps(in, _mm256_cmp_ps(det8, sum, _CMP_LT_OQ));
        in = _mm256_and_ps(in, _mm256_cmp_ps(det8, _mm256_mul_ps(sum, _mm256_set1_ps(1e-5f)), _CMP_GT_OQ));
        mask |= (uint32_t)_mm256_movemask_ps(in) << k;
      }
    }
    return mask;
  };
  auto updatePatch = [&](const std::vector<Tri>& olds, const std::vector<Tri>& news) {
    std::vector<V> point;
    for (size_t which = 0; which < meshes.size(); which++) {
      const Mesh& m = meshes[which];
      const bool had = !olds.empty();
      if (had && !memcmp(&olds[m.first], &news[m.first], sizeof(Tri) * m.count)) continue;
      V lo{1e30f, 1e30f, 1e30f}, hi{-1e30f, -1e30f, -1e30f};
      for (const std::vector<Tri>* s : {had ? &olds : &news, &news})
        for (int c = 0; c < m.count * 3; c++) lo = vmin(lo, vertex(*s, m.first, c)), hi = vmax(hi, vertex(*s, m.first, c));
      point.resize(m.source.size());
      for (size_t i = 0; i < m.source.size(); i++) point[i] = vertex(news, m.first, m.source[i]);
      for (size_t s = 0; s < fs.size(); s++) {
        const Face& f = fs[s];
        work.cull++;
        if (lo.x > f.hi.x || hi.x < f.lo.x || lo.y > f.hi.y || hi.y < f.lo.y || lo.z > f.hi.z || hi.z < f.lo.z) continue;
        V mid = (lo + hi) * .5f, half = (hi - lo) * .5f;
        float reach = std::fabs(f.n.x) * half.x + std::fabs(f.n.y) * half.y + std::fabs(f.n.z) * half.z;
        float above = dot(mid - f.o, f.n);
        if (above + reach <= 0 || above - reach >= 1) continue;
        // Patches within one radius of the mover's box, in face coordinates.
        float u = dot(mid - f.o, f.u), v = dot(mid - f.o, f.v);
        float ru = std::fabs(f.u.x) * half.x + std::fabs(f.u.y) * half.y + std::fabs(f.u.z) * half.z + 1;
        float rv = std::fabs(f.v.x) * half.x + std::fabs(f.v.y) * half.y + std::fabs(f.v.z) * half.z + 1;
        int x0 = std::max(0, (int)std::floor((u - ru) / f.size)), x1 = std::min(f.w - 1, (int)std::ceil((u + ru) / f.size));
        int y0 = std::max(0, (int)std::floor((v - rv) / f.size)), y1 = std::min(f.h - 1, (int)std::ceil((v + rv) / f.size));
        for (int y = y0; y <= y1; y++)
          for (int x = x0; x <= x1; x++) {
            V o = origin(f, x, y);
            V gap = vmax(vmax(lo - o, o - hi), V{0, 0, 0});
            if (dot(gap, gap) > 1) continue;
            work.rows++;  // here: mover views
            size_t texel_ = f.first + (size_t)y * f.w + x;
            uint32_t next = view(point, m, o, above, dirs[s].data());
            uint32_t& last = seen[texel_ * meshes.size() + which];
            for (uint32_t diff = next ^ last; diff; diff &= diff - 1) {
              int k = __builtin_ctz(diff);
              uint8_t& c = small[texel_ * RAYS + k];
              c += next >> k & 1 ? 1 : -1;
              if (c) pushed[texel_] |= 1u << k;
              else pushed[texel_] &= ~(1u << k);
              work.writes++;
            }
            last = next;
          }
        // A patch that left reach no longer sees this mover: the box covers old and new, so none can.
      }
    }
  };
  if (keep) keep->fixed = fixedMask;

  const std::vector<int> part = movers();
  std::vector<uint32_t> truth(texels), before(texels);
  double changed = 0, wrong = 0, rays = 0, pushMs = 0, fullMs = 0;
  Work total;
  for (int fr = 0; fr <= frames; fr++) {
    movingScene(moving, .05f * fr * speed);
    double t0 = now();
    work = {};
    if (mode == OUTLINE) updateOutline(previous, moving);
    else if (mode == PATCH) updatePatch(previous, moving);
    else update(previous, moving);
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
      total.cull += work.cull, total.cast += work.cast, total.rows += work.rows, total.writes += work.writes;
    }
    previous = moving;
    if (keep && fr) keep->moving.push_back(truth);
  }
  double c = changed ? changed : 1;
  printf("| %s | %.4f | %.2f | %.1f | %.1f | %.1f | %.0f | %.0f | %.4f%% |\n", mode == OUTLINE ? "outline" : mode == PATCH ? "patch" : "triangle", texel, speed,
         total.cast / c, total.rows / c, total.writes / c, pushMs / frames, fullMs / frames, 100 * wrong / rays);
  fflush(stdout);
}

// How wrong is a fine point that borrows the movers' rays from its patch? Static rays stay fine.
static void error(const Kept& fine, const Kept& coarse, float fineTexel, float texel) {
  size_t a, b;
  std::vector<Face> ff = faces(fineTexel, a), cf = faces(texel, b);
  double squared = 0, points = 0, wrong = 0, bad = 0;
  for (size_t fr = 0; fr < fine.moving.size(); fr++)
    for (size_t s = 0; s < ff.size(); s++)
      for (int y = 0; y < ff[s].h; y++)
        for (int x = 0; x < ff[s].w; x++) {
          size_t i = ff[s].first + (size_t)y * ff[s].w + x;
          int cx = (int)((x + .5f) * cf[s].w / ff[s].w), cy = (int)((y + .5f) * cf[s].h / ff[s].h);
          size_t j = cf[s].first + (size_t)cy * cf[s].w + cx;
          uint32_t real = fine.fixed[i] | fine.moving[fr][i], got = fine.fixed[i] | coarse.moving[fr][j];
          if (!(fine.moving[fr][i] & ~fine.fixed[i]) && !(coarse.moving[fr][j] & ~fine.fixed[i])) continue;
          double e = (__builtin_popcount(got) - __builtin_popcount(real)) / 32.0;
          points += 1, squared += e * e, wrong += __builtin_popcount(got ^ real), bad += std::fabs(e) >= 2.0 / 32;
        }
  printf("| %.4f | %.4f | %.2f%% | %.2f%% |\n", texel, std::sqrt(squared / points), 100 * wrong / (points * 32),
         100 * bad / points);
}

// Scene, directions and reference answers for the GPU prototype. Little-endian:
// a u32 header length, a JSON header, then the float and u32 blocks it lists.
static void exportScene(const char* path) {
  const int DIRS = 64, FR = 9, SAMPLES = 8192;
  V world[DIRS];
  for (int i = 0; i < DIRS; i++) {
    float z = 1 - 2 * (i + .5f) / DIRS, r = std::sqrt(1 - z * z), phi = 2.3999632f * i;
    world[i] = {r * std::cos(phi), z, r * std::sin(phi)};
  }
  std::vector<float> blob;
  auto put = [&](const void* p, size_t words) {
    size_t at = blob.size();
    blob.resize(at + words);
    memcpy(blob.data() + at, p, words * 4);
    return at;
  };
  std::string head = "{";
  auto key = [&](const std::string& k, size_t at, size_t words) {
    head += "\"" + k + "\":[" + std::to_string(at) + "," + std::to_string(words) + "],";
  };
  key("dirs", put(world, DIRS * 3), DIRS * 3);
  std::vector<Tri> moving;
  const float speeds[2] = {1, .25f}, sizes[2] = {.025f, .0125f};
  for (int s = 0; s < 2; s++) {
    size_t at = blob.size();
    for (int fr = 0; fr < FR; fr++) {
      movingScene(moving, .05f * fr * speeds[s]);
      put(moving.data(), moving.size() * 9);
    }
    key("tris" + std::to_string(s), at, blob.size() - at);
  }
  for (int z = 0; z < 2; z++) {
    size_t texels;
    std::vector<Face> fs = faces(sizes[z], texels);
    std::vector<float> rec;
    std::vector<std::vector<int>> local(fs.size());
    for (size_t i = 0; i < fs.size(); i++) {
      const Face& f = fs[i];
      std::vector<std::pair<float, int>> up;
      for (int j = 0; j < DIRS; j++)
        if (dot(world[j], f.n) > .02f) up.push_back({-dot(world[j], f.n), j});
      std::sort(up.begin(), up.end());
      for (size_t k = 0; k < up.size() && k < 32; k++) local[i].push_back(up[k].second);
      float row[16] = {f.o.x, f.o.y, f.o.z, (float)f.w, f.u.x, f.u.y, f.u.z, (float)f.h,
                       f.v.x, f.v.y, f.v.z, (float)f.first, f.n.x, f.n.y, f.n.z, (float)local[i].size()};
      rec.insert(rec.end(), row, row + 16);
      for (int k = 0; k < 32; k++) rec.push_back(k < (int)local[i].size() ? (float)local[i][k] : -1);
    }
    key("faces" + std::to_string(z), put(rec.data(), rec.size()), rec.size());
    // Sample points within one radius of where movers go.
    V lo{1e30f, 1e30f, 1e30f}, hi{-1e30f, -1e30f, -1e30f};
    movingScene(moving, 0);
    for (const Tri& t : moving)
      for (V p : {t.a, t.b, t.c}) lo = vmin(lo, p), hi = vmax(hi, p);
    std::vector<std::pair<int, int>> near;  // face, texel within face
    for (size_t i = 0; i < fs.size(); i++)
      for (int y = 0; y < fs[i].h; y++)
        for (int x = 0; x < fs[i].w; x++) {
          V o = fs[i].o + fs[i].u * ((x + .5f) * fs[i].size) + fs[i].v * ((y + .5f) * fs[i].size);
          V gap = vmax(vmax(lo - o, o - hi), V{0, 0, 0});
          if (dot(gap, gap) < 1) near.push_back({(int)i, y * fs[i].w + x});
        }
    std::vector<std::pair<int, int>> pick;
    std::vector<uint32_t> ids;
    for (int i = 0; i < SAMPLES; i++) {
      pick.push_back(near[(size_t)i * near.size() / SAMPLES]);
      ids.push_back((uint32_t)(fs[pick.back().first].first + pick.back().second));
    }
    key("sample" + std::to_string(z), put(ids.data(), ids.size()), ids.size());
    for (int s = 0; s < 2; s++) {
      std::vector<uint32_t> truth;
      for (int fr = 0; fr < FR; fr++) {
        movingScene(moving, .05f * fr * speeds[s]);
        Bvh db;
        db.build(moving);
        for (auto& [i, t] : pick) {
          const Face& f = fs[i];
          V o = f.o + f.u * ((t % f.w + .5f) * f.size) + f.v * ((t / f.w + .5f) * f.size);
          uint32_t mask = 0, work = 0;
          for (size_t k = 0; k < local[i].size(); k++)
            if (db.trace(o, world[local[i][k]], 1, work) >= 0) mask |= 1u << k;
          truth.push_back(mask);
        }
      }
      key("truth" + std::to_string(z) + std::to_string(s), put(truth.data(), truth.size()), truth.size());
    }
    head += "\"texels" + std::to_string(z) + "\":" + std::to_string(texels) + ",";
  }
  head += "\"movers\":[";
  for (int n : movers()) head += std::to_string(n) + ",";
  head.back() = ']';
  head += ",\"sizes\":[0.025,0.0125],\"speeds\":[1,0.25],\"frames\":9,\"samples\":8192}";
  while (head.size() % 4) head += ' ';
  uint32_t n = (uint32_t)head.size();
  FILE* out = fopen(path, "wb");
  fwrite(&n, 4, 1, out);
  fwrite(head.data(), 1, n, out);
  fwrite(blob.data(), 4, blob.size(), out);
  fclose(out);
}

int main(int argc, char** argv) {
  if (argc == 3 && !strcmp(argv[1], "export")) return exportScene(argv[2]), 0;
  const float fineTexel = .0125f;
  printf("| Casting | Texel | Speed | Casts per change | Rows or views per change | Writes per change | Push ms | Re-trace all ms | Push wrong |\n");
  printf("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n");
  Kept fine, coarse[3];
  const float sizes[3] = {.025f, .05f, .1f};
  experiment(fineTexel, 1, 8, OUTLINE, &fine);
  experiment(fineTexel, 1, 8, PATCH);
  for (int i = 0; i < 3; i++) {
    experiment(sizes[i], 1, 8, OUTLINE);
    experiment(sizes[i], 1, 8, PATCH, &coarse[i]);
  }
  printf("\nAt %.4f points that movers reach:\n\n| Patch | AO RMS error | Rays wrong | Points off by 2/32 or more |\n| ---: | ---: | ---: | ---: |\n", fineTexel);
  for (int i = 0; i < 3; i++) error(fine, coarse[i], fineTexel, sizes[i]);
}
