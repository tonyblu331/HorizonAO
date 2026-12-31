# Bistro comparison

Builds the Bistro scene for `/compare` and scores each AO method there against
ray-traced AO.

## Results

RMSE against 256 rays per pixel, radius 1.25 m, 640×360, one frame, no history.
Lower is better. `score.py` writes the full table to [results.json](results.json).

| Method | Street | Terrace | Dining room | Mean | Mean with its best curve | Mean grain |
|---|---:|---:|---:|---:|---:|---:|
| HorizonAO Packed (prototype) | 0.161 | 0.148 | 0.157 | 0.155 | 0.148 | 0.0088 |
| GTAO, full resolution | 0.199 | 0.183 | 0.249 | 0.210 | 0.178 | 0.0126 |
| CORTAO | 0.191 | 0.189 | 0.285 | 0.222 | 0.193 | 0.0072 |
| HorizonAO, contrast 1 | 0.216 | 0.200 | 0.279 | 0.232 | 0.197 | 0.0237 |
| N8AO, full resolution | 0.254 | 0.241 | 0.317 | 0.271 | 0.164 | 0.0046 |
| SSAO, full resolution | 0.278 | 0.269 | 0.398 | 0.315 | 0.232 | 0.0065 |

- No method has a contrast curve or extra intensity here. Such a curve is an exponent
  that darkens the picture without finding occlusion. `VBAONode` ships with 1.8, N8AO
  with 5. Earlier scores left those on, and N8AO then looked as close as Packed.
- "Best curve" picks, for each view, the exponent that fits the reference best. No real
  user has that answer, but it shows what a curve can fix. Packed stays ahead and needs
  the smallest one, 1.05 to 1.35.
- `VBAONode` has no filter by default (`softness: 0`) and leaves the most grain.
- Every method is still too bright, because occluders behind surfaces or outside the
  picture are missing from the depth buffer.

These numbers say nothing about speed. On a software renderer (360×640, 4 CPU cores)
the page measured CORTAO at 54 ms, Packed at 124 ms and `VBAONode` at 130 ms. A GPU
can order them differently, so press **Time on this GPU** on real hardware.

Limits: three views of one scene, chosen by hand before scoring. Packed was also tuned
on them. Its result on unseen scenes is in
[research/contact](../contact/README.md#raw-ao-no-contrast). Pixels showing cut-out
foliage are skipped, and foliage cards block rays as if they were solid.

## Limits of a depth buffer

`limits.py` traces the same rays through the scene and through ideal depth buffers, with
surfaces taken to be 0.2 m thick. RMSE, mean of the three views:

| What the tracer can see | RMSE |
|---|---:|
| The depth buffer | 0.150 |
| Plus a second layer | 0.144 |
| A frame 25% wider | 0.133 |
| Both | 0.127 |

A plain depth buffer therefore stops near 0.15 unless it guesses. Rays that pass more
than 0.2 m behind a surface are blocked 8 to 68% of the time, and rays that leave the
frame 15 to 19%. Counting them all as open is what makes AO too bright. Packed counts
them as 25% and 10% blocked. Rendering a wider frame is the best next step on quality,
and it costs 56% more pixels at that width.

## Rebuild

```sh
git clone --depth 1 https://github.com/zeux/niagara_bistro.git nb
npm install
pip install numpy scipy pillow texture2ddecoder embreex
python textures.py
node pack.mjs out/bistro.gltf ../../apps/demo/public/bistro/bistro.glb 0.5 0.002
```

## Score

Start the demo on port 5199, then run:

```sh
node triangles.mjs
python reference.py
node capture.mjs
python score.py
python limits.py S
```
