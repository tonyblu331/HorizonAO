// XeGTAO 1.30 by Intel (MIT, see LICENSE-XeGTAO.txt), ported from HLSL to WebGPU compute.
// https://github.com/GameTechDev/XeGTAO
// For comparison only. Differences from the original: 32-bit depth, and R8 targets are held in
// 32-bit textures with the same rounding, since WebGPU cannot store to R8.

const COMMON = /* wgsl */ `
struct Consts {
  size: vec2<f32>, pixel: vec2<f32>,
  ndcMul: vec2<f32>, ndcAdd: vec2<f32>,
  depth: vec2<f32>, radius: f32, falloff: f32,
  power: f32, distribution: f32, thin: f32, mipOffset: f32,
  slices: f32, steps: f32, blur: f32, last: f32,
}
@group(0) @binding(0) var<uniform> c: Consts;
fn clampTo(p: vec2<i32>) -> vec2<i32> { return clamp(p, vec2<i32>(0), vec2<i32>(c.size) - 1); }
`

const FILTER = /* wgsl */ `fn filter4(d: vec4<f32>) -> f32 {
  let far = max(max(d.x, d.y), max(d.z, d.w));
  let radius = 0.75 * c.radius;
  let range = c.falloff * radius;
  let add = radius * (1.0 - c.falloff) / range + 1.0;
  let w = saturate((far - d) * (-1.0 / range) + add);
  return dot(w, d) / (w.x + w.y + w.z + w.w);
}
`

const PREFILTER = /* wgsl */ `${COMMON}
@group(0) @binding(1) var raw: texture_depth_2d;
@group(0) @binding(2) var out0: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var out1: texture_storage_2d<r32float, write>;
@group(0) @binding(4) var out2: texture_storage_2d<r32float, write>;
@group(0) @binding(5) var out3: texture_storage_2d<r32float, write>;
var<workgroup> scratch: array<array<f32, 8>, 8>;
fn linear(p: vec2<i32>) -> f32 { return c.depth.x / (c.depth.y - textureLoad(raw, clampTo(p), 0)); }
${FILTER}@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>, @builtin(local_invocation_id) g: vec3<u32>) {
  let p = vec2<i32>(id.xy) * 2;
  let d = vec4<f32>(linear(p), linear(p + vec2(1, 0)), linear(p + vec2(0, 1)), linear(p + vec2(1, 1)));
  textureStore(out0, p, vec4(d.x)); textureStore(out0, p + vec2(1, 0), vec4(d.y));
  textureStore(out0, p + vec2(0, 1), vec4(d.z)); textureStore(out0, p + vec2(1, 1), vec4(d.w));
  let m1 = filter4(d);
  textureStore(out1, id.xy, vec4(m1));
  scratch[g.x][g.y] = m1;
  workgroupBarrier();
  if (all(g.xy % 2 == vec2(0u))) {
    let m = filter4(vec4(scratch[g.x][g.y], scratch[g.x + 1][g.y], scratch[g.x][g.y + 1], scratch[g.x + 1][g.y + 1]));
    textureStore(out2, id.xy / 2, vec4(m));
    scratch[g.x][g.y] = m;
  }
  workgroupBarrier();
  if (all(g.xy % 4 == vec2(0u))) {
    let m = filter4(vec4(scratch[g.x][g.y], scratch[g.x + 2][g.y], scratch[g.x][g.y + 2], scratch[g.x + 2][g.y + 2]));
    textureStore(out3, id.xy / 4, vec4(m));
  }
}`

// The original writes this level in the same pass. WebGPU promises only four storage textures.
const LAST_MIP = /* wgsl */ `${COMMON}
@group(0) @binding(1) var from3: texture_2d<f32>;
@group(0) @binding(2) var out4: texture_storage_2d<r32float, write>;
${FILTER}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let p = vec2<i32>(id.xy) * 2;
  let end = vec2<i32>(textureDimensions(from3)) - 1;
  let d = vec4<f32>(
    textureLoad(from3, min(p, end), 0).x, textureLoad(from3, min(p + vec2(1, 0), end), 0).x,
    textureLoad(from3, min(p + vec2(0, 1), end), 0).x, textureLoad(from3, min(p + vec2(1, 1), end), 0).x);
  textureStore(out4, id.xy, vec4(filter4(d)));
}`

const MAIN = /* wgsl */ `${COMMON}
@group(0) @binding(1) var depths: texture_2d<f32>;
@group(0) @binding(2) var normals: texture_2d<f32>;
@group(0) @binding(3) var outAo: texture_storage_2d<r32uint, write>;
@group(0) @binding(4) var outEdges: texture_storage_2d<r32uint, write>;
const PI = 3.1415926535897932;
const HALF_PI = 1.5707963267948966;
fn position(uv: vec2<f32>, z: f32) -> vec3<f32> { return vec3((c.ndcMul * uv + c.ndcAdd) * z, z); }
fn depthAt(uv: vec2<f32>, mip: f32) -> f32 {
  let level = i32(min(round(mip), 4.0));
  let size = vec2<i32>(textureDimensions(depths, level));
  return textureLoad(depths, clamp(vec2<i32>(floor(uv * vec2<f32>(size))), vec2<i32>(0), size - 1), level).x;
}
fn fastSqrt(x: f32) -> f32 { return bitcast<f32>(0x1fbd1df5 + (bitcast<i32>(x) >> 1u)); }
fn fastAcos(v: f32) -> f32 {
  let x = abs(v);
  let r = (-0.156583 * x + HALF_PI) * fastSqrt(max(1.0 - x, 0.0));
  return select(PI - r, r, v >= 0.0);
}
fn hilbert(at: vec2<u32>) -> u32 {
  var p = at % 64u;
  var index = 0u;
  for (var level = 32u; level > 0u; level /= 2u) {
    let rx = select(0u, 1u, (p.x & level) > 0u);
    let ry = select(0u, 1u, (p.y & level) > 0u);
    index += level * level * ((3u * rx) ^ ry);
    if (ry == 0u) {
      if (rx == 1u) { p = 63u - p; }
      p = p.yx;
    }
  }
  return index;
}
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let at = vec2<i32>(id.xy);
  if (any(at >= vec2<i32>(c.size))) { return; }
  let uv = (vec2<f32>(at) + 0.5) * c.pixel;
  var z = textureLoad(depths, at, 0).x;
  let near4 = vec4<f32>(
    textureLoad(depths, clampTo(at - vec2(1, 0)), 0).x, textureLoad(depths, clampTo(at + vec2(1, 0)), 0).x,
    textureLoad(depths, clampTo(at - vec2(0, 1)), 0).x, textureLoad(depths, clampTo(at + vec2(0, 1)), 0).x);
  var e = near4 - z;
  let slopeLR = (e.y - e.x) * 0.5;
  let slopeTB = (e.w - e.z) * 0.5;
  e = min(abs(e), abs(e + vec4(slopeLR, -slopeLR, slopeTB, -slopeTB)));
  e = round(saturate(1.25 - e / (z * 0.011)) * 2.9);
  textureStore(outEdges, at, vec4<u32>(u32(round(dot(e, vec4(64.0, 16.0, 4.0, 1.0))))));
  let held = textureLoad(normals, at, 0).xyz;
  // Sky.
  if (dot(held, held) < 1e-6) { textureStore(outAo, at, vec4<u32>(170u)); return; }
  let N = normalize(held * vec3(1.0, 1.0, -1.0));
  z *= 0.99999;
  let P = position(uv, z);
  let V = normalize(-P);
  let range = c.falloff * c.radius;
  let mul = -1.0 / range;
  let add = c.radius * (1.0 - c.falloff) / range + 1.0;
  let screenRadius = c.radius / (z * c.ndcMul.x * c.pixel.x);
  var visibility = saturate((10.0 - screenRadius) / 100.0) * 0.5;
  let noise = fract(0.5 + f32(hilbert(id.xy)) * vec2(0.75487766624669276, 0.56984029099805327));
  let minS = 1.3 / screenRadius;
  for (var slice = 0.0; slice < c.slices; slice += 1.0) {
    let phi = (slice + noise.x) / c.slices * PI;
    let omega = vec2(cos(phi), -sin(phi)) * screenRadius;
    let direction = vec3(cos(phi), sin(phi), 0.0);
    let ortho = direction - dot(direction, V) * V;
    let axis = normalize(cross(ortho, V));
    let projected = N - axis * dot(N, axis);
    var len = length(projected);
    let cosNorm = saturate(dot(projected, V) / len);
    let n = sign(dot(ortho, projected)) * fastAcos(cosNorm);
    let low0 = cos(n + HALF_PI);
    let low1 = cos(n - HALF_PI);
    var horizon0 = low0;
    var horizon1 = low1;
    for (var step = 0.0; step < c.steps; step += 1.0) {
      let stepNoise = fract(noise.y + (slice + step * c.steps) * 0.6180339887498948482);
      let s = pow((step + stepNoise) / c.steps, c.distribution) + minS;
      var offset = s * omega;
      let mip = clamp(log2(length(offset)) - c.mipOffset, 0.0, 5.0);
      offset = round(offset) * c.pixel;
      let d0 = position(uv + offset, depthAt(uv + offset, mip)) - P;
      let d1 = position(uv - offset, depthAt(uv - offset, mip)) - P;
      let w0 = saturate(length(vec3(d0.xy, d0.z * (1.0 + c.thin))) * mul + add);
      let w1 = saturate(length(vec3(d1.xy, d1.z * (1.0 + c.thin))) * mul + add);
      horizon0 = max(horizon0, mix(low0, dot(d0 / length(d0), V), w0));
      horizon1 = max(horizon1, mix(low1, dot(d1 / length(d1), V), w1));
    }
    len = mix(len, 1.0, 0.05);
    let h0 = -fastAcos(horizon1);
    let h1 = fastAcos(horizon0);
    let arc0 = (cosNorm + 2.0 * h0 * sin(n) - cos(2.0 * h0 - n)) / 4.0;
    let arc1 = (cosNorm + 2.0 * h1 * sin(n) - cos(2.0 * h1 - n)) / 4.0;
    visibility += len * (arc0 + arc1);
  }
  visibility = max(0.03, pow(max(visibility / c.slices, 0.0), c.power));
  textureStore(outAo, at, vec4<u32>(u32(saturate(visibility / 1.5) * 255.0 + 0.5)));
}`

const DENOISE = /* wgsl */ `${COMMON}
@group(0) @binding(1) var ao: texture_2d<u32>;
@group(0) @binding(2) var edgeMap: texture_2d<u32>;
@group(0) @binding(3) var outAo: texture_storage_2d<r32uint, write>;
fn edges(p: vec2<i32>) -> vec4<f32> {
  let v = textureLoad(edgeMap, clampTo(p), 0).x;
  return vec4<f32>((vec4(v) >> vec4(6u, 4u, 2u, 0u)) & vec4(3u)) / 3.0;
}
fn value(p: vec2<i32>) -> f32 { return f32(textureLoad(ao, clampTo(p), 0).x) / 255.0; }
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let p = vec2<i32>(id.xy);
  if (any(p >= vec2<i32>(c.size))) { return; }
  let L = edges(p + vec2(-1, 0)); let R = edges(p + vec2(1, 0));
  let T = edges(p + vec2(0, -1)); let B = edges(p + vec2(0, 1));
  var C = edges(p) * vec4(L.y, R.x, T.w, B.z);
  C = saturate(C + saturate(4.0 - 2.5 - dot(C, vec4(1.0))) / (4.0 - 2.5) * 0.5);
  let diagonal = 0.85 * 0.5;
  let tl = diagonal * (C.x * L.z + C.z * T.x);
  let tr = diagonal * (C.z * T.y + C.y * R.z);
  let bl = diagonal * (C.w * B.x + C.x * L.w);
  let br = diagonal * (C.y * R.w + C.w * B.y);
  let own = select(c.blur / 5.0, c.blur, c.last > 0.5);
  var sum = value(p) * own + value(p + vec2(-1, 0)) * C.x + value(p + vec2(1, 0)) * C.y
    + value(p + vec2(0, -1)) * C.z + value(p + vec2(0, 1)) * C.w
    + value(p + vec2(-1, -1)) * tl + value(p + vec2(1, -1)) * tr
    + value(p + vec2(-1, 1)) * bl + value(p + vec2(1, 1)) * br;
  sum /= own + C.x + C.y + C.z + C.w + tl + tr + bl + br;
  textureStore(outAo, p, vec4<u32>(u32(min(sum * select(1.0, 1.5, c.last > 0.5), 1.0) * 255.0 + 0.5)));
}`

/** Slices and steps of XeGTAO's presets. */
export const XEGTAO_QUALITY = { low: [1, 2], medium: [2, 2], high: [3, 3], ultra: [9, 3] }
/** XeGTAO's own defaults. `power` is a curve on the result: 1 turns it off. */
export const XEGTAO_DEFAULTS = {
  quality: 'high',
  denoise: 1,
  radius: 0.5,
  radiusMultiplier: 1.457,
  falloff: 0.615,
  distribution: 2,
  thin: 0,
  power: 2.2,
  mipOffset: 3.3,
}

/** `camera` is a three.js PerspectiveCamera. `depth` is a depth texture, `normal` holds view normals. */
export function createXeGtao(device, { width, height, depth, normal, camera, ...options }) {
  const o = { ...XEGTAO_DEFAULTS, ...options }
  const [slices, steps] = XEGTAO_QUALITY[o.quality]
  const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING
  const make = (format, mipLevelCount = 1, more = 0) =>
    device.createTexture({ size: [width, height], format, mipLevelCount, usage: usage | more })
  const depths = make('r32float', 5)
  const edges = make('r32uint')
  const ao = [0, 1].map(() => make('r32uint', 1, GPUTextureUsage.COPY_SRC))
  const pipeline = (code) =>
    device.createComputePipeline({
      layout: 'auto',
      compute: { module: device.createShaderModule({ code }), entryPoint: 'main' },
    })
  const [prefilter, lastMip, main, denoise] = [PREFILTER, LAST_MIP, MAIN, DENOISE].map(pipeline)
  const uniforms = [0, 1].map(() =>
    device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
  )
  const group = (to, list) =>
    device.createBindGroup({
      layout: to.getBindGroupLayout(0),
      entries: list.map((resource, binding) => ({ binding, resource })),
    })
  const mip = (m) => depths.createView({ baseMipLevel: m, mipLevelCount: 1 })
  const last = { buffer: uniforms[1] }
  const first = { buffer: uniforms[0] }
  const view = (t) => t.createView()
  const groups = {
    depth: group(prefilter, [first, view(depth), mip(0), mip(1), mip(2), mip(3)]),
    lastMip: group(lastMip, [first, mip(3), mip(4)]),
    main: group(main, [first, view(depths), view(normal), view(ao[0]), view(edges)]),
  }
  // With no denoising the original still runs the last pass, with a blur weight that undoes it.
  const passes = Math.max(1, o.denoise)
  const blurs = Array.from({ length: passes }, (_, i) =>
    group(denoise, [
      i === passes - 1 ? last : first,
      view(ao[i % 2]),
      view(edges),
      view(ao[(i + 1) % 2]),
    ]),
  )
  const result = ao[passes % 2]
  return {
    result,
    draw() {
      const m = camera.projectionMatrix.elements
      const tan = [1 / m[0], 1 / m[5]]
      const { near, far } = camera
      const data = [width, height, 1 / width, 1 / height]
      // Shifted frusta, as with TAA jitter, move the offset by m[8] and m[9].
      data.push(2 * tan[0], -2 * tan[1], tan[0] * (m[8] - 1), tan[1] * (m[9] + 1))
      data.push((far * near) / (far - near), far / (far - near))
      data.push(o.radius * o.radiusMultiplier, Math.max(o.falloff, 1e-3))
      data.push(o.power, o.distribution, o.thin, o.mipOffset, slices, steps)
      data.push(o.denoise === 0 ? 1e4 : 1.2)
      uniforms.forEach((u, i) => device.queue.writeBuffer(u, 0, new Float32Array([...data, i])))
      const encoder = device.createCommandEncoder()
      const run = (to, bindings, x, y) => {
        const pass = encoder.beginComputePass()
        pass.setPipeline(to)
        pass.setBindGroup(0, bindings)
        pass.dispatchWorkgroups(x, y)
        pass.end()
      }
      const [x, y] = [Math.ceil(width / 8), Math.ceil(height / 8)]
      run(prefilter, groups.depth, Math.ceil(width / 16), Math.ceil(height / 16))
      run(lastMip, groups.lastMip, Math.ceil(width / 128), Math.ceil(height / 128))
      run(main, groups.main, x, y)
      for (const blur of blurs) run(denoise, blur, x, y)
      device.queue.submit([encoder.finish()])
    },
    /** AO from 0 to 1, row by row from the top. */
    async read() {
      const stride = Math.ceil((width * 4) / 256) * 256
      const buffer = device.createBuffer({
        size: stride * height,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      })
      const encoder = device.createCommandEncoder()
      encoder.copyTextureToBuffer({ texture: result }, { buffer, bytesPerRow: stride }, [
        width,
        height,
      ])
      device.queue.submit([encoder.finish()])
      await buffer.mapAsync(GPUMapMode.READ)
      const held = new Uint32Array(buffer.getMappedRange())
      const out = new Float32Array(width * height)
      for (let i = 0; i < out.length; i += 1)
        out[i] = held[Math.floor(i / width) * (stride / 4) + (i % width)] / 255
      buffer.destroy()
      return out
    },
    dispose() {
      for (const t of [depths, edges, ...ao]) t.destroy()
      for (const u of uniforms) u.destroy()
    },
  }
}
