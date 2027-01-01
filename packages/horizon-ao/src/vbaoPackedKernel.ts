import { wgsl, wgslFn } from 'three/tsl'

/** One tile covers 4x4 half-res pixels, which is 8x8 full-res pixels. */
export const VBAO_TILE_SPAN = 8

/**
 * Tile layout, 128 bits:
 * - x bits 0-19: log2 of the nearest view depth, offset by 16, over 32 octaves
 * - x bits 20-31: square root of the depth span in octaves, rounded up
 * - y, z, w: sixteen 6 bit steps inside that span. 63 means sky.
 */
export const vbaoTileDepthEncodeFn = wgslFn(`
fn vbaoTileDepthEncode(z0: vec4<f32>, z1: vec4<f32>, z2: vec4<f32>, z3: vec4<f32>) -> vec4<u32> {
  let z = mat4x4<f32>(z0, z1, z2, z3);
  var lo = 1e9;
  var hi = -1e9;
  for (var i = 0u; i < 16u; i++) {
    let d = z[i >> 2u][i & 3u];
    if (d > 0.0) { let l = log2(d); lo = min(lo, l); hi = max(hi, l); }
  }
  if (lo > hi) { return vec4<u32>(0u, 0xffffffffu, 0xffffffffu, 0xffffffffu); }
  let base = u32(clamp(floor((lo + 16.0) * 32768.0), 0.0, 1048575.0));
  let start = f32(base) / 32768.0 - 16.0;
  let span = u32(clamp(ceil(sqrt(max(hi - start, 0.0) / 32.0) * 4095.0), 1.0, 4095.0));
  let root = f32(span) / 4095.0;
  let width = root * root * 32.0;
  var tile = vec4<u32>(base | (span << 20u), 0u, 0u, 0u);
  for (var i = 0u; i < 16u; i++) {
    let d = z[i >> 2u][i & 3u];
    var q = 63u;
    if (d > 0.0) { q = u32(clamp((log2(d) - start) / width * 62.0 + 0.5, 0.0, 62.0)); }
    let bit = i * 6u;
    let word = 1u + (bit >> 5u);
    let at = bit & 31u;
    tile[word] |= q << at;
    if (at > 26u) { tile[word + 1u] |= q >> (32u - at); }
  }
  return tile;
}`)

/** View depth of pixel i in a tile, or -1 for sky. */
export const vbaoTileDepthDecodeFn = wgslFn(`
fn vbaoTileDepthDecode(tile: vec4<u32>, i: u32) -> f32 {
  let bit = i * 6u;
  let word = 1u + (bit >> 5u);
  let at = bit & 31u;
  var q = tile[word] >> at;
  if (at > 26u) { q |= tile[word + 1u] << (32u - at); }
  q &= 63u;
  if (q == 63u) { return -1.0; }
  let root = f32(tile.x >> 20u);
  // The last factor is 32 / 62 / 4095^2, which undoes the scales of the encoder.
  return exp2(f32(tile.x & 1048575u) * 0.000030517578125 - 16.0 + f32(q) * root * root * 3.077871446e-08);
}`)

/** How much nearer or deeper than both sides a pixel must be to count as thin, in octaves (2%). */
const THIN_STEP = 0.0286

/**
 * Whether a tile shows something thin, such as a rail, or a narrow gap: a pixel nearer, or
 * deeper, than some pixel on both sides of it in its row or column. Sky counts as far away.
 */
export const vbaoTileThinFn = wgslFn(`
fn vbaoTileThin(tile: vec4<u32>) -> bool {
  let root = f32(tile.x >> 20u);
  let gap = vec4<f32>(${THIN_STEP} / (root * root * 3.077871446e-08));
  var m = mat4x4<f32>();
  for (var i = 0u; i < 16u; i++) {
    let bit = i * 6u;
    let word = 1u + (bit >> 5u);
    let at = bit & 31u;
    var q = tile[word] >> at;
    if (at > 26u) { q |= tile[word + 1u] << (32u - at); }
    q &= 63u;
    m[i >> 2u][i & 3u] = select(f32(q), 1e9, q == 63u);
  }
  for (var turn = 0; turn < 2; turn++) {
    let near = max(min(m[0], max(m[2], m[3])) - m[1], min(max(m[0], m[1]), m[3]) - m[2]);
    let deep = max(m[1] - max(m[0], min(m[2], m[3])), m[2] - max(min(m[0], m[1]), m[3]));
    if (any(max(near, deep) > gap)) { return true; }
    m = transpose(m);
  }
  return false;
}`)

/** Unit normal to 8 bits: an octahedral map with 4 bits per axis. */
export const vbaoTileNormalEncodeFn = wgslFn(`
fn vbaoTileNormalEncode(n: vec3<f32>) -> u32 {
  var o = n.xy / max(abs(n.x) + abs(n.y) + abs(n.z), 1e-6);
  if (n.z < 0.0) { o = (1.0 - abs(o.yx)) * select(vec2<f32>(-1.0), vec2<f32>(1.0), o >= vec2<f32>(0.0)); }
  let q = vec2<u32>(floor(clamp(o * 0.5 + 0.5, vec2<f32>(0.0), vec2<f32>(1.0)) * 15.0 + 0.5));
  return q.x | (q.y << 4u);
}`)

/** Normal of pixel i in a tile of sixteen encoded normals. */
export const vbaoTileNormalDecodeFn = wgslFn(`
fn vbaoTileNormalDecode(tile: vec4<u32>, i: u32) -> vec3<f32> {
  let q = tile[i >> 2u] >> (8u * (i & 3u));
  let o = vec2<f32>(f32(q & 15u), f32((q >> 4u) & 15u)) / 15.0 * 2.0 - 1.0;
  let z = 1.0 - abs(o.x) - abs(o.y);
  let fold = vec2<f32>(max(-z, 0.0));
  return normalize(vec3<f32>(o + select(fold, -fold, o >= vec2<f32>(0.0)), z));
}`)

/** View position of a full-res pixel. proj holds m00, m11, m02 and m12 of the projection. */
export const vbaoPackedViewFn = wgslFn(`
fn vbaoPackedView(pixel: vec2<f32>, depth: f32, fullSize: vec2<f32>, proj: vec4<f32>) -> vec3<f32> {
  let ndc = vec2<f32>(1.0, -1.0) * ((pixel + 0.5) / fullSize * 2.0 - 1.0);
  return vec3<f32>((ndc + proj.zw) * depth / proj.xy, -depth);
}`)

/** Half-res pixel to the full-res pixel it stands for. */
export const vbaoPackedFullPixelFn = wgslFn(`
fn vbaoPackedFullPixel(h: vec2<i32>, fullSize: vec2<f32>) -> vec2<f32> {
  return min(vec2<f32>(h * 2 + vec2<i32>(h.y & 1, h.x & 1)), fullSize - 1.0);
}`)

/**
 * Share of a slice's visible arc on one side of a direction. x runs along the slice and y
 * toward the eye. Same integral as `fastArea`, but any length of (x, y) will do. norm is
 * 0.5 over the whole arc.
 */
const vbaoPackedAreaFn = wgslFn(`
fn vbaoPackedArea(x: f32, y: f32, sg: f32, cg: f32, norm: f32) -> f32 {
  let scale = inverseSqrt(max(x * x + y * y, 1e-15));
  let s = abs(x) * scale;
  let c = y * scale;
  let e = abs(c);
  let arc = sqrt(1.0 - min(e, 1.0)) * (1.5707288 + e * (-0.2121144 + e * (0.0742610 - 0.0187293 * e)));
  let t = select(arc, 3.14159265359 - arc, c < 0.0);
  let integral = 0.5 + (s * (cg * x * scale - sg * c) + sg * (t - 1.570796326795)) * norm;
  return select(clamp(integral, 0.0, 1.0), select(0.0, 1.0, x >= 0.0), cg * y + sg * x < 0.0);
}`)

/**
 * Share of rays that are blocked where the depth buffer cannot tell. Counting them all as
 * open makes AO too bright.
 * - hidden: goes behind the assumed thickness of a surface and stays there. Ray tracing
 *   Bistro gives 0.78.
 * - passed: goes behind a surface, then a later sample shows it in the open, as behind a
 *   pole. Ray tracing gives 0.18.
 * - offscreen: leaves the frame. Ray tracing gives 0.15 to 0.2.
 * All are set lower than traced, which costs less where AO fades with distance.
 */
const BLOCKED_HIDDEN = 0.7
const BLOCKED_PASSED = 0.1
const BLOCKED_OFFSCREEN = 0.1

/** With `fade`: how far away a hidden blocker is taken to be, in radii. Its real distance is unknown. */
const HIDDEN_DISTANCE = 0.6

/** Most frames that history counts for. */
const HISTORY_FRAMES = 12
/** How far history may stray from this frame, in standard deviations of the rotations. */
const HISTORY_ROOM = 0.185
/** Frames of history kept where a change in AO is real rather than sampling noise. */
const HISTORY_BRIEF = 1
/** Full-res pixels, and share of depth, a surface may drift from the camera's own motion. */
const HISTORY_STILL = [0.1, 0.003] as const

/**
 * Sky visibility for one half-res pixel: 2 slices, 2 sides, 10 steps. With `fast`, 1 slice and
 * 12 steps, on a checkerboard. Its pixels hold the even half of the 16 rotations, 8 in all.
 * Tiles that are thin keep the full trace even then.
 *
 * `steady` traces 2 slices of 8 steps in place of that one. Flicker is the noise of too few
 * directions, so this lowers it where no history does. Samples further apart step over more, so
 * each stands for more depth.
 *
 * With `fade`, a hit at distance d blocks 1 - fade * d / radius of its directions. Samples go
 * outward, so the first one to cover a sector is the nearest hit in that direction.
 */
export const vbaoPackedTraceSource = (fade: boolean, fast: boolean, steady: boolean) => `
fn vbaoPackedTrace${fade ? 'Fade' : ''}(tiles: texture_2d<u32>, halfPixel: vec2<f32>, pixel: vec2<f32>, P: vec3<f32>, N: vec3<f32>, fullSize: vec2<f32>, proj: vec4<f32>, radius: f32, thickness: f32${fade ? ', fade: f32' : ''}${fast ? ', thin: bool' : ''}) -> f32 {
  ${fast ? `let slices = ${steady ? '2' : 'select(1, 2, thin)'};\n  let steps = select(${steady ? 8 : 12}, 10, thin);` : 'const slices = 2;\n  const steps = 10;'}
  let turns = ${fast ? 'select(8.0, 16.0, thin)' : '16.0'};
  // A 4x4 Bayer matrix, 4 bits each.
  let order = vec2<u32>(0x6e4ca280u, 0x5d7f91b3u);
  let home = vec2<i32>(halfPixel);
  let halfSize = vec2<i32>(ceil(fullSize * 0.5));
  let turn = (f32((order[u32(home.y >> 1u) & 1u] >> u32(4 * ((home.x & 3) + 4 * (home.y & 1)))) & 15u) + 0.5) / turns;
  let shift = (f32((order[1u - (u32(home.x >> 1u) & 1u)] >> u32(4 * ((home.y & 3) + 4 * (home.x & 1)))) & 15u) + 0.5) / turns;
  let V = normalize(-P);
  let T0 = normalize(select(cross(V, vec3<f32>(0.0, 1.0, 0.0)), cross(V, vec3<f32>(1.0, 0.0, 0.0)), abs(V.x) < 0.9));
  let T1 = cross(V, T0);
  let reach = radius + thickness;
  let depth = -P.z;
  let far = length(P);
  // A pixel at depth z lies at z * (pixel * step + first).
  let step = vec2<f32>(2.0, -2.0) / (fullSize * proj.xy);
  let first = (vec2<f32>(-1.0, 1.0) + proj.zw) / proj.xy + 0.5 * step;
  var held = vec2<i32>(-1, -1);
  var tile = vec4<u32>(0u);
  var open = 0.0;
  var mass = 0.0;
  for (var i = 0; i < slices; i++) {
    let phi = (f32(i) + turn) * ${fast && !steady ? 'select(3.14159265359, 1.57079632679, thin)' : 1.57079632679};
    let S = T0 * cos(phi) + T1 * sin(phi);
    let B = cross(S, V);
    let flat = N - B * dot(N, B);
    let len = sqrt(max(dot(flat, flat), 1e-8));
    let Q = flat / len;
    let sg = dot(Q, S);
    let cg = max(dot(Q, V), 1e-5);
    let total = cg + sg * atan2(sg, cg);
    let norm = 0.5 / total;
    var mask = 0u;
    ${fade ? 'var blocked = 0.0;' : ''}
    var maybe = 0u;
    // Of those, the ones a later sample shows to be clear.
    var passed = 0u;
    var lost = vec2<f32>(0.0);
    // Sectors below split belong to side 1.
    let split = u32(clamp(round(vbaoPackedArea(0.0, 1.0, sg, cg, norm) * 32.0), 0.0, 32.0));
    let low = select(0xffffffffu >> (32u - split), 0u, split == 0u);
    for (var side = 0; side < 2; side++) {
      let sideBits = select(low, ~low, side == 0);
      let toward = select(-1.0, 1.0, side == 0);
      let dir = S * toward;
      let end = P + dir * radius;
      let ndc = end.xy * proj.xy / max(-end.z, 1e-4) - proj.zw;
      let goal = (ndc * vec2<f32>(0.5, -0.5) + 0.5) * fullSize - 0.5;
      let jitter = fract(shift + f32(i) * 0.5 + f32(side) * 0.25);
      for (var j = 0; j < steps; j++) {
        if ((mask & sideBits) == sideBits) { break; }
        let t = (f32(j) + jitter) / f32(steps);
        let at = mix(pixel, goal, t * sqrt(t));
        if (any(at < vec2<f32>(-0.5)) || any(at > fullSize - 0.5)) { lost[side] += 1.0 / f32(steps); continue; }
        let h = clamp(vec2<i32>(floor((at + 0.5) * 0.5)), vec2<i32>(0), halfSize - 1);
        if (all(h == home)) { continue; }
        let cell = h >> vec2<u32>(2u);
        if (any(cell != held)) { tile = textureLoad(tiles, cell, 0); held = cell; }
        let z = vbaoTileDepthDecode(tile, u32((h.x & 3) + 4 * (h.y & 3)));
        if (z < 0.0) { passed |= maybe & sideBits; continue; }
        let X = z * vec3<f32>(vbaoPackedFullPixel(h, fullSize) * step + first, -1.0);
        let D = X - P;
        let d2 = dot(D, D);
        let x = dot(D, S);
        if (d2 <= 1e-8 || x * toward <= 0.0) { continue; }
        if (dot(D, N) < 0.001 * depth) { passed |= maybe & sideBits; continue; }
        let near = d2 <= reach * reach;
        let pending = maybe & ~passed & sideBits;
        if (!near && pending == 0u) { continue; }
        let y = dot(D, V);
        let a = vbaoPackedArea(x, y, sg, cg, norm);
        if (pending != 0u) {
          let e = u32(round(a * 32.0));
          let under = select(0xffffffffu >> (32u - e), 0u, e == 0u);
          passed |= pending & select(~under, under, side == 0);
        }
        if (!near) { continue; }
        let inv = inverseSqrt(dot(X, X));
        let k = min(${fast && steady ? 'thickness * select(1.5, 1.0, thin)' : 'thickness'}, sqrt(d2) * 0.95) * inv;
        let b = vbaoPackedArea(x + k * x, y + k * (y - far), sg, cg, norm);
        // The same view ray from the back of the sample to where it leaves the AO radius.
        let w = dot(D, X) * inv;
        let s = sqrt(max(w * w - d2 + radius * radius, 0.0)) - w;
        if (s > thickness) {
          let r = s * inv;
          let c = vbaoPackedArea(x + r * x, y + r * (y - far), sg, cg, norm);
          let m0 = u32(ceil(min(b, c) * 32.0 - 0.5));
          let m1 = u32(floor(max(b, c) * 32.0 - 0.5) + 1.0);
          if (m1 > m0) { maybe |= (0xffffffffu >> (32u - (m1 - m0))) << m0; }
        }
        let u0 = min(a, b);
        let u1 = max(a, b);
        let wide = (u1 - u0) * 32.0;
        ${fade ? 'let before = mask;' : ''}
        if (wide >= 1.0) {
          let k0 = u32(ceil(u0 * 32.0 - 0.5));
          let k1 = u32(floor(u1 * 32.0 - 0.5) + 1.0);
          if (k1 > k0) { mask |= (0xffffffffu >> (32u - (k1 - k0))) << k0; }
        } else if (wide > 1e-5 && fract(jitter + f32(j) * 0.618034) < wide) {
          mask |= 1u << u32(clamp(floor((u0 + u1) * 16.0), 0.0, 31.0));
        }
        ${fade ? 'blocked += f32(countOneBits(mask & ~before)) * (1.0 - fade * min(sqrt(d2) / radius, 1.0));' : ''}
      }
    }
    let free = vec2<f32>(f32(countOneBits(~mask & ~low)), f32(countOneBits(~mask & low)));
    open += (1.0 - (${fade ? 'blocked' : 'f32(countOneBits(mask))'} + (${BLOCKED_HIDDEN} * f32(countOneBits(maybe & ~mask & ~passed)) + ${BLOCKED_PASSED} * f32(countOneBits(maybe & ~mask & passed)))${fade ? ` * (1.0 - fade * ${HIDDEN_DISTANCE})` : ''} + ${BLOCKED_OFFSCREEN} * dot(free, lost)) / 32.0) * len * total;
    mass += len * total;
  }
  return open / max(mass, 1e-4);
}`
const traceIncludes = [vbaoPackedAreaFn, vbaoTileDepthDecodeFn, vbaoPackedFullPixelFn] as never
export const vbaoPackedTraceFn = (fade: boolean, fast: boolean, steady: boolean) =>
  wgslFn(vbaoPackedTraceSource(fade, fast, steady), traceIncludes)

/**
 * What one tile's blend reads, decoded once: its 4x4 pixels and a border on each side, of two
 * pixels or, with `fast`, four.
 */
const nearTexels = (fast: boolean) =>
  wgsl(`
var<private> vbaoNearDepth: array<f32, ${fast ? 144 : 64}>;
// AO in bits 0-7, normal in bits 8-15.
var<private> vbaoNearWord: array<u32, ${fast ? 144 : 64}>;
`)

/** Fills them for the tile at cell. Off screen and sky get depth -1. Returns the tile's depths. */
const gatherSource = (fast: boolean) => `
fn vbaoPackedGather(depthTiles: texture_2d<u32>, aoTiles: texture_2d<u32>, normalTiles: texture_2d<u32>, cell: vec2<i32>, fullSize: vec2<f32>) -> vec4<u32> {
  let halfSize = vec2<i32>(ceil(fullSize * 0.5));
  for (var block = 0; block < 9; block++) {
    let side = vec2<i32>(block % 3, block / 3) - 1;
    let corner = (cell + side) * 4;
    let depths = textureLoad(depthTiles, cell + side, 0);
    let values = textureLoad(aoTiles, cell + side, 0);
    let normals = textureLoad(normalTiles, cell + side, 0);
    let lo = select(vec2<i32>(0), vec2<i32>(${fast ? 0 : 2}), side < vec2<i32>(0));
    let hi = select(vec2<i32>(3), vec2<i32>(${fast ? 3 : 1}), side > vec2<i32>(0));
    for (var y = lo.y; y <= hi.y; y++) {
      for (var x = lo.x; x <= hi.x; x++) {
        let h = corner + vec2<i32>(x, y);
        let i = u32(x + 4 * y);
        let inside = all(h >= vec2<i32>(0)) && all(h < halfSize);
        let at = u32((side.x * 4 + x + ${fast ? 4 : 2}) + ${fast ? 12 : 8} * (side.y * 4 + y + ${fast ? 4 : 2}));
        let bit = 8u * (i & 3u);
        vbaoNearDepth[at] = select(-1.0, vbaoTileDepthDecode(depths, i), inside);
        vbaoNearWord[at] = ((values[i >> 2u] >> bit) & 255u) | (((normals[i >> 2u] >> bit) & 255u) << 8u);
      }
    }
  }
  return textureLoad(depthTiles, cell, 0);
}`

/**
 * Half-res blend of the 16 rotations around one pixel, held to its own plane.
 * The plane test alone mixes the faces of slats thinner than its tolerance, so
 * pixels must also face a similar way. The ramp is wide because stored normals
 * are only good to a few degrees.
 *
 * With `fast` the window is 9x9, and its checkerboard holds each rotation four times. Tiles
 * that are thin keep the 5x5 one. A stored 0 is a pixel that was not traced.
 * With `spread` it also returns how far the rotations lie apart, which bounds history.
 */
export const vbaoPackedBlendSource = (spread: boolean, fast: boolean) => `
fn vbaoPackedBlend${spread ? 'Spread' : ''}(place: u32, halfPixel: vec2<f32>, P: vec3<f32>, N: vec3<f32>, code: u32, ${fast ? 'thin: bool, ' : ''}fullSize: vec2<f32>, proj: vec4<f32>) -> ${spread ? 'vec2<f32>' : 'f32'} {
  // A centered window. Its border counts half, so each rotation counts equally.
  let reach = ${fast ? 'select(4, 2, thin)' : '2'};
  let size = u32(2 * reach + 1);
  let rim = u32(2 * reach - 1);
  let first = vec2<i32>(floor(halfPixel)) - reach;
  let corner = (place & 3u) + ${fast ? 12 : 8}u * (place >> 2u)${fast ? ' + select(0u, 26u, thin)' : ''};
  let depth = -P.z;
  // In units of depth: a pixel at depth z lies z * (level + slope . pixel) - rest off the plane.
  let scale = 1.0 / depth;
  let slope = vec2<f32>(2.0, -2.0) * N.xy / (fullSize * proj.xy);
  let level = dot(N.xy * (proj.zw + vec2<f32>(-1.0, 1.0)) / proj.xy, vec2<f32>(1.0)) - N.z + 0.5 * (slope.x + slope.y);
  let rest = dot(P, N) * scale;
  var sum = 0.0;
  var mass = 0.0;
  var looseSum = 0.0;
  var looseMass = 1e-9;
  ${spread ? 'var squares = 0.0;' : ''}
  for (var y = 0u; y < size; y++) {
    let rowShare = select(1.0, 0.5, (y & rim) == 0u);
    for (var x = ${fast ? 'select((y + u32(first.x + first.y)) & 1u, 0u, thin); x < size; x += select(2u, 1u, thin)' : '0u; x < size; x++'}) {
      let at = corner + x + ${fast ? 12 : 8}u * y;
      let z = vbaoNearDepth[at];
      let near = z * scale - 1.0;
      if (abs(near) > 0.14) { continue; }
      let share = rowShare * select(1.0, 0.5, (x & rim) == 0u);
      let word = vbaoNearWord[at];
      let ao = f32(word & 255u);
      ${fast ? 'if (thin && ao == 0.0) { continue; }' : ''}
      let off = z * scale * (dot(vbaoPackedFullPixel(first + vec2<i32>(vec2<u32>(x, y)), fullSize), slope) + level) - rest;
      let loose = share / (1.0 + 4000.0 * near * near);
      looseSum += loose * ao;
      looseMass += loose;
      let fit = 1.0 - 7000.0 * off * off;
      if (fit <= 0.0) { continue; }
      var tight = share * fit * fit;
      // Most neighbors store the same normal, which needs no decoding.
      if ((word >> 8u) != code) {
        tight *= clamp((dot(vbaoTileNormalDecode(vec4<u32>(word >> 8u), 0u), N) - 0.5) * 2.5, 0.0, 1.0);
      }
      sum += tight * ao;
      ${spread ? 'squares += tight * ao * ao;' : ''}
      mass += tight;
    }
  }
  if (mass > 0.02) {
    let mean = sum / mass;
    return ${spread ? 'vec2<f32>(mean, sqrt(max(squares / mass - mean * mean, 0.0)))' : 'mean'} / 255.0;
  }
  let far = (sum + looseSum * 0.02) / (mass + looseMass * 0.02 + 1e-9) / 255.0;
  return ${spread ? 'vec2<f32>(far, 0.1)' : 'far'};
}`
const blendIncludes = [
  vbaoTileDepthDecodeFn,
  vbaoTileNormalDecodeFn,
  vbaoPackedFullPixelFn,
] as never

/** The blend and the gather that must run before it. They share their texels. */
export function vbaoPackedBlendFns(spread: boolean, fast: boolean) {
  const texels = nearTexels(fast)
  return {
    gather: wgslFn(gatherSource(fast), [vbaoTileDepthDecodeFn, texels] as never),
    blend: wgslFn(vbaoPackedBlendSource(spread, fast), [
      vbaoTileNormalDecodeFn,
      vbaoPackedFullPixelFn,
      texels,
    ] as never),
  }
}

/**
 * Last frame's AO and frame count at a half-res position, or 0 where that frame shows
 * another surface. P and N are in last frame's view. History texels hold 12 bits of AO and
 * a 4 bit count per pixel, 8 pixels in each of two textures.
 */
export const vbaoPackedHistoryFn = wgslFn(
  `
fn vbaoPackedHistory(depthTiles: texture_2d<u32>, low: texture_2d<u32>, high: texture_2d<u32>, at: vec2<f32>, shift: f32, own: f32, P: vec3<f32>, N: vec3<f32>, fullSize: vec2<f32>, proj: vec4<f32>) -> vec2<f32> {
  let halfSize = vec2<i32>(ceil(fullSize * 0.5));
  let first = vec2<i32>(floor(at));
  let part = at - vec2<f32>(first);
  let scale = 1.0 / max(-P.z, 1e-4);
  let slope = vec2<f32>(2.0, -2.0) * N.xy / (fullSize * proj.xy);
  let level = dot(N.xy * (proj.zw + vec2<f32>(-1.0, 1.0)) / proj.xy, vec2<f32>(1.0)) - N.z + 0.5 * (slope.x + slope.y);
  let rest = dot(P, N) * scale;
  var sum = vec2<f32>(0.0);
  var mass = 0.0;
  var drift = 0.0;
  if (P.z >= 0.0) { return sum; }
  for (var tap = 0; tap < 4; tap++) {
    let step = vec2<i32>(tap & 1, tap >> 1u);
    let h = first + step;
    let side = mix(1.0 - part, part, vec2<f32>(step));
    let weight = side.x * side.y;
    if (weight < 1e-3 || any(h < vec2<i32>(0)) || any(h >= halfSize)) { continue; }
    let cell = h >> vec2<u32>(2u);
    let i = u32((h.x & 3) + 4 * (h.y & 3));
    let z = vbaoTileDepthDecode(textureLoad(depthTiles, cell, 0), i);
    if (z < 0.0 || abs(z * scale - 1.0) > 0.14) { continue; }
    let off = z * scale * (dot(vbaoPackedFullPixel(h, fullSize), slope) + level) - rest;
    if (abs(off) > 0.012) { continue; }
    var tile = vec4<u32>(0u);
    if (i < 8u) { tile = textureLoad(low, cell, 0); } else { tile = textureLoad(high, cell, 0); }
    let bits = tile[(i & 7u) >> 1u] >> (16u * (i & 1u));
    let count = (bits >> 12u) & 15u;
    if (count == 0u) { continue; }
    sum += weight * vec2<f32>(f32(bits & 4095u) / 4095.0, f32(count));
    mass += weight;
    drift += weight * abs(off);
  }
  if (mass < 0.1) { return vec2<f32>(0.0); }
  let old = sum / mass;
  // Still on screen: the noise is the same each frame. Moving by itself: its AO changes as it goes.
  if (shift < 0.05 || own > ${HISTORY_STILL[0]} || drift > ${HISTORY_STILL[1]} * mass) { return vec2<f32>(old.x, min(old.y, ${HISTORY_BRIEF}.0)); }
  return old;
}`,
  [vbaoTileDepthDecodeFn, vbaoPackedFullPixelFn] as never,
)

/**
 * Mixes this frame (AO, spread) into history (AO, count). History may not stray further
 * from this frame than the rotations do, so AO follows objects that move away.
 */
export const vbaoPackedMergeFn = wgslFn(`
fn vbaoPackedMerge(now: vec2<f32>, old: vec2<f32>) -> vec2<f32> {
  if (old.y < 0.5) { return vec2<f32>(now.x, 1.0); }
  let room = ${HISTORY_ROOM} * now.y + 0.01;
  let kept = clamp(old.x, now.x - room, now.x + room);
  let count = min(round(old.y) + 1.0, ${HISTORY_FRAMES}.0);
  return vec2<f32>(mix(kept, now.x, 1.0 / count), count);
}`)

/** Full-res value from the four nearest half-res pixels, weighed by the pixel's own plane. */
const upsampleSource = (history: boolean) => `
fn vbaoPackedUpsample${history ? 'History' : ''}(depthTiles: texture_2d<u32>, aoTiles: texture_2d<u32>, ${history ? 'highTiles: texture_2d<u32>, ' : ''}normalTiles: texture_2d<u32>, pixel: vec2<f32>, P: vec3<f32>, N: vec3<f32>, fullSize: vec2<f32>, proj: vec4<f32>) -> f32 {
  let halfSize = vec2<i32>(ceil(fullSize * 0.5));
  let center = (pixel + 0.5) * 0.5 - 0.5;
  let first = vec2<i32>(floor(center));
  let part = center - vec2<f32>(first);
  let depth = -P.z;
  // In units of depth: a pixel at depth z lies z * (level + slope . pixel) - rest off the plane.
  let scale = 1.0 / depth;
  let slope = vec2<f32>(2.0, -2.0) * N.xy / (fullSize * proj.xy);
  let level = dot(N.xy * (proj.zw + vec2<f32>(-1.0, 1.0)) / proj.xy, vec2<f32>(1.0)) - N.z + 0.5 * (slope.x + slope.y);
  let rest = dot(P, N) * scale;
  var sum = 0.0;
  var mass = 0.0;
  var held = vec2<i32>(-1, -1);
  var depths = vec4<u32>(0u);
  var values = vec4<u32>(0u);
  ${history ? 'var high = vec4<u32>(0u);' : ''}
  var normals = vec4<u32>(0u);
  var heldCode = 256u;
  var agree = 1.0;
  for (var tap = 0; tap < 4; tap++) {
    let step = vec2<i32>(tap & 1, tap >> 1u);
    let h = clamp(first + step, vec2<i32>(0), halfSize - 1);
    let cell = h >> vec2<u32>(2u);
    if (any(cell != held)) { depths = textureLoad(depthTiles, cell, 0); values = textureLoad(aoTiles, cell, 0); ${history ? 'high = textureLoad(highTiles, cell, 0);' : ''} normals = textureLoad(normalTiles, cell, 0); held = cell; }
    let i = u32((h.x & 3) + 4 * (h.y & 3));
    let z = vbaoTileDepthDecode(depths, i);
    let side = mix(1.0 - part, part, vec2<f32>(step));
    let off = z * scale * (dot(vbaoPackedFullPixel(h, fullSize), slope) + level) - rest;
    let gap = z * scale - 1.0;
    let code = (normals[i >> 2u] >> (8u * (i & 3u))) & 255u;
    if (code != heldCode) {
      agree = clamp((dot(vbaoTileNormalDecode(normals, i), N) - 0.5) * 2.5, 0.001, 1.0);
      heldCode = code;
    }
    let weight = agree * select(side.x * side.y + 0.01, 0.0, z < 0.0) / (1.0 + 20000.0 * off * off + 50.0 * gap * gap);
    ${
      history
        ? 'let word = select(high, values, i < 8u)[(i & 7u) >> 1u]; sum += weight * f32((word >> (16u * (i & 1u))) & 4095u);'
        : 'sum += weight * f32((values[i >> 2u] >> (8u * (i & 3u))) & 255u);'
    }
    mass += weight + 1e-9;
  }
  return sum / mass / ${history ? '4095.0' : '255.0'};
}`
export const vbaoPackedUpsampleFn = wgslFn(upsampleSource(false), blendIncludes)
export const vbaoPackedUpsampleHistoryFn = wgslFn(upsampleSource(true), blendIncludes)
