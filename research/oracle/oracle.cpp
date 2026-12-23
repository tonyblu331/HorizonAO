// Certificate lifetime oracle. Rules are in README.md.
// g++ -O3 -march=native -fopenmp oracle.cpp -o /tmp/oracle && /tmp/oracle
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

struct V {
  float x, y, z;
  float operator[](int i) const { return i == 0 ? x : i == 1 ? y : z; }
};
static V operator+(V a, V b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
static V operator-(V a, V b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
static V operator*(V a, float s) { return {a.x * s, a.y * s, a.z * s}; }
static float dot(V a, V b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static V cross(V a, V b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }
static V norm(V a) { return a * (1 / std::sqrt(dot(a, a))); }
static V vmin(V a, V b) { return {std::min(a.x, b.x), std::min(a.y, b.y), std::min(a.z, b.z)}; }
static V vmax(V a, V b) { return {std::max(a.x, b.x), std::max(a.y, b.y), std::max(a.z, b.z)}; }

struct Tri {
  V a, b, c;
};

// Segment/triangle and ray/triangle. Two-sided. Returns t or a huge value.
static float hitTri(const Tri& t, V o, V d, float tmax) {
  V e1 = t.b - t.a, e2 = t.c - t.a, p = cross(d, e2);
  float det = dot(e1, p);
  if (std::fabs(det) < 1e-10f) return 1e30f;
  float inv = 1 / det;
  V s = o - t.a;
  float u = dot(s, p) * inv;
  if (u < 0 || u > 1) return 1e30f;
  V q = cross(s, e1);
  float v = dot(d, q) * inv;
  if (v < 0 || u + v > 1) return 1e30f;
  float h = dot(e2, q) * inv;
  return h > 1e-5f && h < tmax ? h : 1e30f;
}

struct Node {
  V lo, hi;
  int left, first, count;
};

struct Bvh {
  std::vector<Node> nodes;
  std::vector<int> order;
  const std::vector<Tri>* tris = nullptr;

  void build(const std::vector<Tri>& t) {
    tris = &t;
    order.resize(t.size());
    for (size_t i = 0; i < t.size(); i++) order[i] = (int)i;
    nodes.clear();
    nodes.push_back({});
    split(0, 0, (int)t.size());
    refit();
  }

  void split(int n, int first, int count) {
    nodes[n].first = first;
    nodes[n].count = count;
    nodes[n].left = -1;
    if (count <= 4) return;
    V lo{1e30f, 1e30f, 1e30f}, hi{-1e30f, -1e30f, -1e30f};
    auto mid = [&](int i) {
      const Tri& t = (*tris)[i];
      return (t.a + t.b + t.c) * (1.f / 3);
    };
    for (int i = first; i < first + count; i++) {
      lo = vmin(lo, mid(order[i]));
      hi = vmax(hi, mid(order[i]));
    }
    V e = hi - lo;
    int axis = e.x > e.y && e.x > e.z ? 0 : e.y > e.z ? 1 : 2;
    int half = count / 2;
    std::nth_element(order.begin() + first, order.begin() + first + half, order.begin() + first + count,
                     [&](int a, int b) { return mid(a)[axis] < mid(b)[axis]; });
    int left = (int)nodes.size();
    nodes.push_back({});
    nodes.push_back({});
    nodes[n].left = left;
    nodes[n].count = 0;
    split(left, first, half);
    split(left + 1, first + half, count - half);
  }

  // Children always follow parents, so a reverse sweep is enough.
  void refit() {
    for (int n = (int)nodes.size() - 1; n >= 0; n--) {
      Node& k = nodes[n];
      V lo{1e30f, 1e30f, 1e30f}, hi{-1e30f, -1e30f, -1e30f};
      if (k.left < 0) {
        for (int i = k.first; i < k.first + k.count; i++) {
          const Tri& t = (*tris)[order[i]];
          lo = vmin(lo, vmin(t.a, vmin(t.b, t.c)));
          hi = vmax(hi, vmax(t.a, vmax(t.b, t.c)));
        }
      } else {
        lo = vmin(nodes[k.left].lo, nodes[k.left + 1].lo);
        hi = vmax(nodes[k.left].hi, nodes[k.left + 1].hi);
      }
      k.lo = lo;
      k.hi = hi;
    }
  }

  static bool box(const Node& n, V o, V inv, float tmax, float& enter) {
    V a = {(n.lo.x - o.x) * inv.x, (n.lo.y - o.y) * inv.y, (n.lo.z - o.z) * inv.z};
    V b = {(n.hi.x - o.x) * inv.x, (n.hi.y - o.y) * inv.y, (n.hi.z - o.z) * inv.z};
    V l = vmin(a, b), h = vmax(a, b);
    enter = std::max(0.f, std::max(l.x, std::max(l.y, l.z)));
    return enter <= std::min(tmax, std::min(h.x, std::min(h.y, h.z)));
  }

  // Any hit (nearest=false) or closest hit. Returns the triangle or -1 and adds the tests done.
  int trace(V o, V d, float tmax, uint32_t& work, bool nearest = false, float* at = nullptr) const {
    if (tris->empty()) return -1;
    V inv = {1 / (std::fabs(d.x) < 1e-9f ? 1e-9f : d.x), 1 / (std::fabs(d.y) < 1e-9f ? 1e-9f : d.y),
             1 / (std::fabs(d.z) < 1e-9f ? 1e-9f : d.z)};
    float e;
    work++;
    if (!box(nodes[0], o, inv, tmax, e)) return -1;
    int stack[64], top = 0, found = -1;
    stack[top++] = 0;
    while (top) {
      const Node& n = nodes[stack[--top]];
      if (n.left < 0) {
        for (int i = n.first; i < n.first + n.count; i++) {
          work++;
          float h = hitTri((*tris)[order[i]], o, d, tmax);
          if (h < 1e29f) {
            found = order[i];
            if (at) *at = h;
            if (!nearest) return found;
            tmax = h;
          }
        }
        continue;
      }
      float a, b;
      work += 2;
      bool l = box(nodes[n.left], o, inv, tmax, a), r = box(nodes[n.left + 1], o, inv, tmax, b);
      if (l && r) {
        stack[top++] = a < b ? n.left + 1 : n.left;
        stack[top++] = a < b ? n.left : n.left + 1;
      } else if (l) {
        stack[top++] = n.left;
      } else if (r) {
        stack[top++] = n.left + 1;
      }
    }
    return found;
  }
};

// ---- scene ----

static void quad(std::vector<Tri>& t, V a, V b, V c, V d) {
  t.push_back({a, b, c});
  t.push_back({a, c, d});
}

static void box(std::vector<Tri>& t, V c, V h, float yaw = 0) {
  float cs = std::cos(yaw), sn = std::sin(yaw);
  V p[8];
  for (int i = 0; i < 8; i++) {
    V q{(i & 1 ? h.x : -h.x), (i & 2 ? h.y : -h.y), (i & 4 ? h.z : -h.z)};
    p[i] = c + V{q.x * cs + q.z * sn, q.y, -q.x * sn + q.z * cs};
  }
  int f[6][4] = {{0, 1, 3, 2}, {4, 6, 7, 5}, {0, 4, 5, 1}, {2, 3, 7, 6}, {0, 2, 6, 4}, {1, 5, 7, 3}};
  for (auto& s : f) quad(t, p[s[0]], p[s[1]], p[s[2]], p[s[3]]);
}

static float rnd(uint32_t& s) {
  s = s * 1664525u + 1013904223u;
  return (s >> 8) / 16777216.f;
}

static std::vector<Tri> staticScene() {
  std::vector<Tri> t;
  for (int x = -12; x < 12; x++)
    for (int z = -12; z < 12; z++)
      quad(t, {x * .4f, 0, z * .4f}, {x * .4f, 0, z * .4f + .4f}, {x * .4f + .4f, 0, z * .4f + .4f},
           {x * .4f + .4f, 0, z * .4f});
  box(t, {0, 1.2f, -2.6f}, {4, 1.2f, .1f});
  box(t, {-3.2f, 1.2f, 0}, {.1f, 1.2f, 3});
  for (int i = 0; i < 8; i++) box(t, {-1.9f, .25f + i * .16f, -1.6f}, {.6f, .012f, .1f}, .3f);
  for (int i = 0; i < 12; i++) box(t, {.5f + i * .15f, .4f, -1.0f}, {.012f, .4f, .012f});
  box(t, {1.3f, .82f, -1.0f}, {.95f, .02f, .04f});
  for (int i = 0; i < 4; i++) box(t, {2.2f, .08f + i * .16f, .2f - i * .22f}, {.45f, .08f, .12f});
  uint32_t s = 7;
  for (int i = 0; i < 10; i++) {
    float h = .1f + .35f * rnd(s);
    box(t, {-2.4f + 4.8f * rnd(s), h, -2.0f + 3.4f * rnd(s)}, {.1f + .2f * rnd(s), h, .1f + .2f * rnd(s)}, 3 * rnd(s));
  }
  return t;
}

// Same triangle count and order every frame, so the BVH only needs a refit.
static void movingScene(std::vector<Tri>& t, float time) {
  t.clear();
  uint32_t s = 99;
  for (int i = 0; i < 160; i++) {  // swaying blades, 4 segments each
    V base{-1.4f + 1.6f * rnd(s), 0, -.2f + 1.3f * rnd(s)};
    float h = .25f + .3f * rnd(s), yaw = 6.283f * rnd(s), phase = 6.283f * rnd(s);
    V side{std::cos(yaw) * .018f, 0, std::sin(yaw) * .018f};
    V lo = base;
    for (int k = 1; k <= 4; k++) {
      float u = k / 4.f, bend = .14f * u * u * std::sin(time + phase + base.x * 2);
      V hi = base + V{bend, h * u, bend * .4f};
      quad(t, lo - side, lo + side, hi + side * (1 - u * .8f), hi - side * (1 - u * .8f));
      lo = hi;
    }
  }
  const int rings = 16, sides = 10;  // bending tube
  auto ring = [&](int r, int a) {
    float u = r / float(rings), ang = 6.283f * a / sides, rad = .14f * (1 - .6f * u);
    V c{1.0f + .45f * u * u * std::sin(.8f * time), 1.1f * u, .3f + .35f * u * u * std::cos(.6f * time)};
    return c + V{std::cos(ang) * rad, 0, std::sin(ang) * rad};
  };
  for (int r = 0; r < rings; r++)
    for (int a = 0; a < sides; a++) quad(t, ring(r, a), ring(r, a + 1), ring(r + 1, a + 1), ring(r + 1, a));
  for (int i = 0; i < 3; i++)  // spinning, bobbing blocks
    box(t, {-.3f + i * .8f, .65f + .2f * std::sin(time * .7f + i * 2), -.35f}, {.14f, .14f, .14f}, time * .6f + i);
}

// ---- experiment ----

const int W = 256, H = 192, FRAMES = 64, RAYS = 32, N = W * H;

struct Result {
  double base = 0, generous = 0, temporal1 = 0, spatial1 = 0, temporalRay = 0, spatialRay = 0, full = 0;
  double cells = 0, mixed = 0, renewals = 0, dynamicPixels = 0, pixels = 0, rays = 0, wrong = 0, price = 0;
};

static Result run(bool movingCamera, float speed) {
  std::vector<Tri> fixed = staticScene(), moving;
  movingScene(moving, 0);
  Bvh sb, db;
  sb.build(fixed);
  db.build(moving);
  const int fixedCount = (int)fixed.size();

  struct Recv {
    V p, n;
    int tri;
  };
  std::vector<Recv> now(N), before(N, {{0, 0, 0}, {0, 0, 0}, -1});
  std::vector<int> blocker(N * RAYS, -1);  // last frame's blocker, per pixel and ray
  std::vector<uint8_t> generousHit(N * RAYS, 0);
  std::vector<uint32_t> cost(N * RAYS), loose(N * RAYS);
  std::vector<uint8_t> hit(N * RAYS);
  const int TW = W / 4, TH = H / 4;
  std::vector<int8_t> state(TW * TH * RAYS, -1);  // 0 clear, 1 blocked, 2 mixed

  V local[RAYS];
  for (int i = 0; i < RAYS; i++) {
    uint32_t b = i;
    b = (b << 16) | (b >> 16);
    b = ((b & 0x55555555u) << 1) | ((b & 0xAAAAAAAAu) >> 1);
    b = ((b & 0x33333333u) << 2) | ((b & 0xCCCCCCCCu) >> 2);
    b = ((b & 0x0F0F0F0Fu) << 4) | ((b & 0xF0F0F0F0u) >> 4);
    b = ((b & 0x00FF00FFu) << 8) | ((b & 0xFF00FF00u) >> 8);
    float u = (i + .5f) / RAYS, phi = 6.2831853f * (b * 2.3283064e-10f), r = std::sqrt(u);
    local[i] = {r * std::cos(phi), r * std::sin(phi), std::sqrt(1 - u)};
  }

  Result out;
  // Price of one renewal in the sensitivity case: the mean full traversal of one ray in frame 0.
  float price = 1;
  for (int f = 0; f < FRAMES; f++) {
    float time = .05f * f * speed;
    movingScene(moving, time);
    db.refit();
    float c = movingCamera ? .02f * f * speed : 0;
    V eye{.9f - c, 1.7f, 2.9f - c * .3f}, at{-.1f - c * .5f, .4f, -.6f};
    V fw = norm(at - eye), right = norm(cross(fw, {0, 1, 0})), up = cross(right, fw);
    const float focal = W * .5f / std::tan(.55f);

#pragma omp parallel for schedule(dynamic, 64)
    for (int i = 0; i < N; i++) {
      int x = i % W, y = i / W;
      V d = norm(right * ((x + .5f - W * .5f) / focal) + up * ((H * .5f - y - .5f) / focal) + fw);
      uint32_t unused = 0;
      float ts = 1e30f, td = 1e30f;
      int a = sb.trace(eye, d, 100, unused, true, &ts);
      int b = db.trace(eye, d, std::min(ts, 100.f), unused, true, &td);
      int tri = b >= 0 ? fixedCount + b : a;
      if (tri < 0) {
        now[i] = {{0, 0, 0}, {0, 0, 0}, -1};
        continue;
      }
      const Tri& t = tri < fixedCount ? fixed[tri] : moving[tri - fixedCount];
      V n = norm(cross(t.b - t.a, t.c - t.a));
      if (dot(n, d) > 0) n = n * -1;
      now[i] = {eye + d * (b >= 0 ? td : ts), n, tri};
    }

    double base = 0, generous = 0, full = 0, rays = 0, wrong = 0;
#pragma omp parallel for schedule(dynamic, 64) reduction(+ : base, generous, full, rays, wrong)
    for (int i = 0; i < N; i++) {
      const Recv& r = now[i];
      if (r.tri < 0) continue;
      float sg = std::copysign(1.f, r.n.z), a = -1 / (sg + r.n.z), bb = r.n.x * r.n.y * a;
      V t{1 + sg * r.n.x * r.n.x * a, sg * bb, -sg * r.n.x}, bt{bb, sg + r.n.y * r.n.y * a, -r.n.y};
      V o = r.p + r.n * 4e-4f;
      const Recv& q = before[i];
      bool fixedNow = r.tri < fixedCount;
      // Exact: the very same point. Generous: the same static triangle under the same pixel.
      bool samePoint = fixedNow && q.tri == r.tri && std::fabs(q.p.x - r.p.x) + std::fabs(q.p.y - r.p.y) +
                                                             std::fabs(q.p.z - r.p.z) < 1e-6f;
      bool sameFace = fixedNow && q.tri == r.tri;
      for (int k = 0; k < RAYS; k++) {
        int j = i * RAYS + k;
        V d = t * local[k].x + bt * local[k].y + r.n * local[k].z;
        uint32_t w = 0;
        int truth = sb.trace(o, d, 1, w);
        if (truth < 0) {
          int m = db.trace(o, d, 1, w);
          if (m >= 0) truth = fixedCount + m;
        }
        full += w;
        rays += 1;
        hit[j] = truth >= 0;

        // Baseline with blocker retest, then the two cheap routes.
        auto cached = [&](bool clearRoute, bool wasHit, int last, int& found) -> uint32_t {
          uint32_t used = 0;
          if (last >= 0) {
            used++;
            const Tri& bl = last < fixedCount ? fixed[last] : moving[last - fixedCount];
            if (hitTri(bl, o, d, 1) < 1e29f) {
              found = last;
              return used;
            }
          }
          if (clearRoute && !wasHit) {
            int m = db.trace(o, d, 1, used);
            found = m >= 0 ? fixedCount + m : -1;
            return used;
          }
          found = sb.trace(o, d, 1, used);
          if (found < 0) {
            int m = db.trace(o, d, 1, used);
            if (m >= 0) found = fixedCount + m;
          }
          return used;
        };
        int exact = -1, approx = -1;
        cost[j] = cached(samePoint, blocker[j] >= 0, blocker[j], exact);
        loose[j] = cached(sameFace, generousHit[j] != 0, blocker[j], approx);
        if ((exact >= 0) != (truth >= 0)) wrong += 1;
        base += cost[j];
        generous += loose[j];
        blocker[j] = exact;
        generousHit[j] = approx >= 0;
      }
    }
    if (wrong != 0) {
      fprintf(stderr, "exact baseline disagrees with full traversal on %.0f rays\n", wrong);
      exit(1);
    }
    if (f == 0) price = (float)(full / rays);
    out.base += base;
    out.generous += generous;
    out.full += full;
    out.rays += rays;
    out.price = price;

    for (int ty = 0; ty < TH; ty++)
      for (int tx = 0; tx < TW; tx++)
        for (int k = 0; k < RAYS; k++) {
          int count = 0, hits = 0;
          double sum = 0;
          for (int p = 0; p < 16; p++) {
            int i = (ty * 4 + p / 4) * W + tx * 4 + p % 4;
            if (now[i].tri < 0) continue;
            count++;
            hits += hit[i * RAYS + k];
            sum += cost[i * RAYS + k];
          }
          int c = ty * TW * RAYS + tx * RAYS + k;
          if (!count) {
            state[c] = -1;
            continue;
          }
          int s = hits == 0 ? 0 : hits == count ? 1 : 2;
          bool renew = s != state[c];
          out.cells += 1;
          if (s == 2) {
            out.mixed += 1;
            out.temporal1 += sum;
            out.spatial1 += sum;
            out.temporalRay += sum;
            out.spatialRay += sum;
          } else {
            out.spatial1 += std::min(1.0, sum);
            out.spatialRay += std::min((double)price, sum);
            if (renew) {
              out.renewals += 1;
              out.temporal1 += std::min(1.0, sum);
              out.temporalRay += std::min((double)price, sum);
            }
          }
          state[c] = (int8_t)s;
        }
    for (int i = 0; i < N; i++)
      if (now[i].tri >= 0) {
        out.pixels += 1;
        out.dynamicPixels += now[i].tri >= fixedCount;
      }
    before = now;
  }
  return out;
}

// Traversal must agree with testing every triangle.
static void selfCheck() {
  std::vector<Tri> fixed = staticScene(), moving;
  movingScene(moving, 0);
  Bvh db;
  db.build(moving);
  movingScene(moving, 1.7f);
  db.refit();
  Bvh sb;
  sb.build(fixed);
  uint32_t s = 5, w = 0;
  for (int i = 0; i < 20000; i++) {
    V o{-2.5f + 5 * rnd(s), 1.3f * rnd(s), -2.2f + 4 * rnd(s)};
    V d = norm({rnd(s) - .5f, rnd(s) - .5f, rnd(s) - .5f});
    for (auto pair : {std::make_pair(&sb, &fixed), std::make_pair(&db, &moving)}) {
      bool slow = false;
      for (const Tri& t : *pair.second) slow |= hitTri(t, o, d, 1) < 1e29f;
      if (slow != (pair.first->trace(o, d, 1, w) >= 0)) {
        fprintf(stderr, "BVH disagrees with brute force\n");
        exit(1);
      }
    }
  }
  printf("triangles: %zu static, %zu moving. BVH matches brute force on 20000 rays.\n\n", fixed.size(), moving.size());
}

int main() {
  selfCheck();
  struct Case {
    const char* name;
    bool camera;
    float speed;
  } cases[] = {{"moving camera, speed 1 (verdict)", true, 1},
               {"moving camera, speed 0.25", true, .25f},
               {"static camera, speed 1", false, 1},
               {"static camera, speed 0.25", false, .25f},
               {"static camera, speed 0 (control)", false, 0}};
  printf("| Run | G1 base/oracle | G2 no-memory/oracle | G1 ray-priced | G2 ray-priced | Mixed cells | Renewed uniform cells | Base/full | Moving pixels |\n");
  printf("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n");
  for (auto& c : cases) {
    Result r = run(c.camera, c.speed);
    printf("| %s | %.2f | %.2f | %.2f | %.2f | %.1f%% | %.1f%% | %.2f | %.1f%% |\n", c.name, r.base / r.temporal1,
           r.spatial1 / r.temporal1, r.base / r.temporalRay, r.spatialRay / r.temporalRay, 100 * r.mixed / r.cells,
           100 * r.renewals / (r.cells - r.mixed), r.base / r.full, 100 * r.dynamicPixels / r.pixels);
    fprintf(stderr, "%s: base %.4g generous %.4g oracle %.4g no-memory %.4g full %.4g price %.1f generous/oracle %.2f\n", c.name,
            r.base, r.generous, r.temporal1, r.spatial1, r.full, r.price, r.generous / r.temporal1);
    fflush(stdout);
  }
}
