# Bistro comparison

Builds the Bistro scene for `/compare` and scores each AO method there against
ray-traced AO.

## Results

RMSE against 256 rays per pixel, radius 1.25 m, 640×360, one frame, no history.
Lower is better. `score.py` writes the full table to [results.json](results.json).

| Method | Street | Terrace | Dining room | Mean grain |
|---|---:|---:|---:|---:|
| HorizonAO Packed (prototype) | 0.168 | 0.151 | 0.189 | 0.0108 |
| HorizonAO (defaults) | 0.203 | 0.218 | 0.212 | 0.0359 |
| CORTAO | 0.191 | 0.189 | 0.285 | 0.0072 |
| N8AO, full resolution | 0.167 | 0.166 | 0.178 | 0.0137 |
| GTAO, full resolution | 0.199 | 0.183 | 0.249 | 0.0126 |
| SSAO, full resolution | 0.271 | 0.260 | 0.384 | 0.0081 |

- Packed is closer to the reference than CORTAO on all three views.
- N8AO is as close as Packed, but it runs at full resolution.
- The shipped `VBAONode` defaults have no filter (`softness: 0`) and contrast 1.8.
  They leave the most grain of all methods in every view.
- Most methods come out too bright, because occluders behind surfaces or outside the
  picture are missing from the depth buffer.

These numbers say nothing about speed. On a software renderer (360×640, 4 CPU cores)
the page measured CORTAO at 68 ms, `VBAONode` at 133 ms and Packed at 204 ms. A GPU
can order them differently, so press **Time on this GPU** on real hardware.

Limits: three views of one scene, chosen by hand before scoring. Pixels showing
cut-out foliage are skipped, and foliage cards block rays as if they were solid. Each
method keeps its own strength and contrast settings.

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
```
