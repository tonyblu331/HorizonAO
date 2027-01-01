# Bistro comparison

Builds the Bistro scene for `/compare` and scores each AO method there against
ray-traced AO.

## Results

RMSE against 256 rays per pixel, radius 1.25 m, 640×360, one frame, no history.
Lower is better. `score.py` writes the full table to [results.json](results.json).

| Method | Street | Terrace | Dining room | Mean | Mean with its best curve | Mean grain |
|---|---:|---:|---:|---:|---:|---:|
| HorizonAO Packed (prototype) | 0.154 | 0.143 | 0.146 | 0.148 | 0.143 | 0.0085 |
| HorizonAO Packed, wide frame | 0.150 | 0.138 | 0.132 | 0.140 | 0.136 | 0.0085 |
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
  the smallest one, 1.05 to 1.3.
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

## Challenge

Run before the change in [Hidden directions](#hidden-directions), so Packed's numbers
here and under Wider frame are the older, higher ones.

Six tests meant to break the result above, with pass rules written before the runs. The
twelve new cameras came from a fixed random rule. In two of them rays hit the backs of
walls that the renderer does not draw, on 82% and 94% of pixels, so the reference shows
another picture. That filter was added after the first look. RMSE on the other ten, with
the views Packed wins in brackets:

| Method, no curve | Hard radius | Fades by 1 − (d/r)² | Fades by 1 − d/r |
|---|---:|---:|---:|
| HorizonAO Packed | 0.108 | 0.092 | 0.091 |
| CORTAO | 0.134 (10) | 0.104 (8) | 0.093 (7) |
| CORTAO, full resolution | 0.124 (10) | 0.094 (7) | 0.084 (4) |
| GTAO | 0.137 (10) | 0.103 (9) | 0.087 (4) |
| HorizonAO, contrast 1 | 0.164 (10) | 0.139 (10) | 0.124 (10) |
| N8AO, intensity 1 | 0.175 (10) | 0.139 (9) | 0.116 (9) |

- **New views: pass.** All twelve views: 0.129 against 0.152 for CORTAO and 0.153 for
  GTAO. Packed wins 12 and 11.
- **Is the hidden-direction guess just contrast? No, but the gain is small.** A curve
  that darkens the old Packed by the same amount scores 0.112 against 0.108, 9 of 10.
- **A curve is not always useless.** Fitted on the old three views, it takes N8AO from
  0.181 to 0.136 on all twelve new ones. It made `VBAONode` worse, 0.174 to 0.185. Report
  curves openly, fit them on other scenes, and never mix them with raw rows.
- **Another definition of AO: fail.** With a 1 − d/r fade, GTAO and full-resolution
  CORTAO score lower, though the 95% intervals reach zero. The lead belongs to
  hard-radius AO.
- **Equal time: pass for hard radius.** CORTAO with 48 samples or at full resolution
  still trails.
- **Camera turn of 6 degrees: pass, with a weakness.** The guess adds no flicker on
  average (0.031 before and after). CORTAO changes less (0.027), and on a blank wall the
  off-screen guess adds shading that moves with the camera (0.004 to 0.012).

Per-view numbers and cameras are in [challenge.json](challenge.json), which uses 128 rays
per pixel. The capture page for these views is not in the repository.

Packed against XeGTAO, and on a second scene, is in [XeGTAO and Sponza](../xegtao/README.md).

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
frame 15 to 19%. Counting them all as open is what makes AO too bright. Packed counted
them as 25% and 10% blocked until the change below.

## Hidden directions

One share for every hidden direction is wrong nearly everywhere. Of thirteen cues tested
on rays from twelve training views, one gave almost all of the gain: does the ray come
back into view? If it goes behind a surface and stays there, it is blocked 78% of the
time. If a later sample shows it in the open, as behind a pole, 18%. The trace now keeps
the two apart per pixel and counts them as 70% and 10%.

Values were picked on the training views and seeds 201 to 208. Pass rules were written
first, and the test set was scored with that design only: twelve new Bistro views and
synthetic seeds 601 to 608.

| RMSE, lower is better | One share (25%) | Per pixel | CORTAO |
|---|---:|---:|---:|
| Bistro, hard radius | 0.120 | 0.116 | 0.148 |
| Bistro, wide frame | not run | 0.112 | |
| Bistro, fades by 1 − (d/r)² | 0.110 | 0.109 | 0.126 |
| Bistro, fades by 1 − d/r | 0.112 | 0.114 | 0.117 |
| Synthetic scenes | 0.085 | 0.079 | 0.108 |
| Synthetic, thin objects | 0.131 | 0.124 | 0.178 |

- Better on all twelve Bistro views, and on eleven of twelve against one share raised
  until the picture is equally dark (0.117). So this is not just a darker picture.
  A [later test](../prior-art/README.md#the-50-test) on fresh views did not confirm this: one
  share of 50% does as well in Bistro and better in Sponza.
- With a 1 − d/r fade it is slightly worse, on ten of twelve views. Full-resolution CORTAO
  (0.104) and GTAO (0.108) lead there.
- Flicker rises a little: 3% over a 6° turn in Bistro, 4% on the synthetic scenes.
- Knowing the true answer for every hidden ray would only have cut the training error
  from 0.098 to 0.093, so little is left to gain here.
- About 2% slower on a software renderer, after making the rest of the trace cheaper.

Per-view numbers and cameras are in [hidden.json](hidden.json).

## Flicker

The per-pixel estimate raised flicker, so it was measured where people see it: how much
the AO of the same surface point changes between neighboring frames, here 0.3° of turn
plus 1 cm sideways. On training views the estimate caused about 4% of it. Most came from
having few directions per pixel.

The blend window was 4×4 and off center, so it jumped as surfaces moved. It is now a
centered 5×5 with a border that counts half. Each of the 16 rotations still weighs the
same, and it reads the same four texels. Scored once on twelve new Bistro views and
synthetic seeds 701 to 708:

| Lower is better | One share (25%) | Per pixel, old blend | Per pixel, new blend | CORTAO | GTAO |
|---|---:|---:|---:|---:|---:|
| Bistro flicker, ×1000 | 6.17 | 6.45 | 6.05 | 7.78 | 4.29 |
| Bistro RMSE | 0.109 | 0.106 | 0.106 | 0.142 | 0.141 |
| Synthetic flicker, ×1000 | 19.8 | 20.3 | 19.3 | 23.6 | |
| Synthetic RMSE | 0.069 | 0.063 | 0.063 | 0.085 | |
| Synthetic thin objects | 0.126 | 0.119 | 0.118 | 0.190 | |

- Less flicker than the old blend on all twelve views. Below CORTAO on eight of twelve.
- GTAO flickers least on every view. It runs at full resolution.
- What remains sits on railings, windows and object edges. On training views, three times
  as many directions cut flicker by 23%, which costs too much.
- More directions with fewer steps also flicker less, but give back the accuracy.
- About 3% slower on a software renderer, after removing repeated math.

Per-view numbers and cameras are in [flicker.json](flicker.json).

## History

With a `velocity` texture from the scene pass, Packed reuses previous frames. This is a
separate mode: every other table here is one frame on its own. Pass rules were written
first, values were picked on the training views, and twelve new views were scored once.
The history column was scored again on the same views after the fix under More motion.

- Camera test: 0.3° and 1 cm per frame, scored after 12 frames.
- Object test: a 0.5 m box slides 4 cm per frame. Error against ray tracing with the box,
  near its path.

| Lower is better | Packed | Packed, history | CORTAO | CORTAO, history | GTAO |
|---|---:|---:|---:|---:|---:|
| Flicker, ×1000 | 10.2 | 4.7 | 14.3 | 3.1 | 7.8 |
| RMSE, camera moving | 0.125 | 0.124 | 0.165 | 0.166 | 0.170 |
| RMSE, object moving | 0.107 | 0.107 | 0.138 | 0.139 | 0.161 |

- Flicker falls on all twelve views, by 45 to 62%, and is below GTAO on all twelve.
- CORTAO with history is steadier on every view, with a third more error.
- The moving box adds no error on average. The worst view goes from 0.025 to 0.026.
- A hard camera cut without a reset leaves no trace on the three views tried.
- It works with the wider frame: flicker goes from 10.0 to 4.4 and RMSE stays at 0.12 on
  the same twelve views. Before the fix below, history read that camera one draw too early.
- Letting history stray further cuts more flicker, but leaves AO behind the box. Changing
  the sample pattern each frame gained nothing, so it stays fixed.
- AO takes about 7% longer on a software renderer, and the scene also has to write
  velocity, which was not timed.

### More motion

Four kinds of motion the first tests left out, on twelve more unseen views. Error may rise
by 3% at most, near the moving thing and on it. Flicker must fall by 25%.

| RMSE, lower is better | Packed | First version | Now | CORTAO, history |
|---|---:|---:|---:|---:|
| Skinned walker, around it | 0.081 | 0.082 | 0.081 | 0.116 |
| Skinned walker, on it | 0.072 | 0.074 | 0.073 | 0.145 |
| Box moving in depth, around it | 0.093 | 0.095 | 0.093 | 0.154 |
| Box moving in depth, on it | 0.088 | 0.091 | 0.088 | 0.157 |
| The same with a moving camera, on it | 0.088 | 0.090 | 0.088 | 0.156 |
| The same with TAA jitter, on it | 0.090 | 0.092 | 0.090 | 0.154 |

| TAA jitter, flicker ×1000 | Packed | First version | Now | CORTAO, history |
|---|---:|---:|---:|---:|
| Still camera | 18.9 | 11.7 | 12.1 | 6.5 |
| Moving camera | 10.1 | 4.6 | 4.8 | 4.5 |

- The first version failed. AO lagged on walkers and on boxes moving in depth, by up to
  9.7% more error on the box.
- A first fix failed on twelve unseen views, which then became tuning data. The table is a
  second set of unseen views. They are easier: the first version misses by little there.
- The fix keeps one frame of history where a change in AO must be real: on pixels that
  stay put on screen, and on surfaces that move by themselves.
- It costs a little steadiness: training flicker goes from 3.75 to 3.91.
- The walker is five skinned limbs, and it lacks clear ground in two views. The box lacks
  space in one.

Not tested: morph targets, and a full TRAA pass on top of the jitter. Design and limits are in
[ADR-018](../../openspec/adr/ADR-018-packed-history.md), per-view numbers in
[history.json](history.json) and [history-gaps.json](history-gaps.json).

## Faster

Packed cost 134 ms at 640×360 on a software renderer against 56 ms for CORTAO. Two changes:

- **For everyone:** the blend decodes each nearby depth once per tile, not once per use. 123 ms,
  same picture (mean change 0.00005).
- **`fast: true`, opt-in:** traces a checkerboard, 1 slice of 12 steps in place of 2 of 10, and
  blends over 9x9. Tiles that show something thin keep Packed's own trace and blend. 84 ms, or
  95 ms with history. Without history it now traces 2 slices of 8 steps, see the end of this part.

A tile counts as thin if one of its 4x4 pixels is over 2% nearer, or deeper, than both sides of it
in its row or column. Without this, fast took 75 ms and lost the most on slats and rails.

12 new views in each of four scenes, scored once. Error is RMSE against ray tracing with a
hard radius and no contrast. In brackets: views out of 12 with less error than CORTAO.

| | Time | Bistro | Sponza | San Miguel | Power Plant |
|---|---:|---:|---:|---:|---:|
| Packed | 120 ms | 0.115 (12) | 0.115 (9) | 0.113 (12) | 0.108 (12) |
| Fast, no thin test | 75 ms | 0.124 (12) | 0.115 (12) | 0.119 (12) | 0.113 (12) |
| Packed, fast | 84 ms | 0.122 (12) | 0.115 (12) | 0.117 (12) | 0.111 (12) |
| Packed, fast, with history | 95 ms | 0.120 (12) | 0.115 (11) | 0.116 (12) | 0.110 (12) |
| CORTAO | 56 ms | 0.149 | 0.144 | 0.164 | 0.145 |

| Flicker ×1000 while moving | Bistro | Sponza | San Miguel | Power Plant |
|---|---:|---:|---:|---:|
| Packed | 9.9 | 4.3 | 9.9 | 7.9 |
| Packed, fast | 15.9 | 6.6 | 14.1 | 11.1 |
| Packed, fast, with history | 6.3 | 2.0 | 4.6 | 4.2 |
| CORTAO, without its history | 13.2 | 7.6 | 14.7 | 9.8 |

| Against Packed | Thin objects, 24 new synthetic scenes | Thin objects, four real scenes | All, real scenes |
|---|---:|---:|---:|
| Fast, no thin test | +20.4% | +4.8% | +4.4% |
| Packed, fast | +4.3% | +2.8% | +3.0% |

- **The rule, written first:** thin-object error in the synthetic scenes at most 10% above Packed,
  at most 85 ms, at most 3.5% more error in the real scenes, and less error than CORTAO on 9 of 12
  views in every scene. It passes. Time is close: an earlier, noisier run gave 88 ms.
- **Time follows the scene.** More thin tiles cost more: 81 ms and 86 ms on the two timed views.
  A frame full of foliage or railings moves toward Packed's own time.
- **Flicker without history was the weak spot.** It is 40 to 61% above Packed's, and lower than
  CORTAO's on 18 of 48 views. So fast is not the default.
- **With history** it flickers less than plain Packed and CORTAO on all 48 views, with 2.1% more
  error than Packed. History needs a velocity texture, which is not timed.
- **With `fade`** fast has 5.0% more error than faded Packed, and beats CORTAO on 10, 5, 12 and 8
  views. Faded Packed itself beats it on 11, 5, 12 and 9.
- CORTAO is still faster, by 28 ms.
- Not kept: 7 or 8 steps in thin tiles (loses about what it saves), 1%, 3%, 8% and 20% thresholds,
  testing only for nearer pixels, two slices on the whole checkerboard, and filling gaps between
  samples.
- These times are from a CPU. On a GPU the shared decode trades texture reads for 0.5 to 1.2 KB
  of shader memory per tile, and tiles of both kinds side by side may cost more. NOT RUN.

Settings were picked on views and synthetic scenes used before. Per-view numbers and cameras are in
[fast.json](fast.json).

### Less flicker without history

The flicker is noise from too few directions. Halving the samples adds 40 to 50% of it. So without
`velocity`, fast now traces 2 slices of 8 steps, and each sample counts as 1.5 times thicker, as
samples further apart step over more. With `velocity`, nothing changed. 12 other new views per scene:

| Flicker ×1000 while moving | Time | Bistro | Sponza | San Miguel | Power Plant |
|---|---:|---:|---:|---:|---:|
| Packed | 121 ms | 7.1 | 4.6 | 11.7 | 10.5 |
| Fast, 1 slice | 86 ms | 11.4 | 7.3 | 16.2 | 13.7 |
| Fast, 2 slices | 94 ms | 9.1 | 5.3 | 13.1 | 11.6 |
| CORTAO, without its history | 56 ms | 9.9 | 7.3 | 17.0 | 10.9 |

| Error | Bistro | Sponza | San Miguel | Power Plant |
|---|---:|---:|---:|---:|
| Packed | 0.105 | 0.111 | 0.128 | 0.122 |
| Fast, 1 slice | 0.112 | 0.111 | 0.131 | 0.123 |
| Fast, 2 slices | 0.113 | 0.115 | 0.133 | 0.125 |
| CORTAO | 0.144 | 0.138 | 0.169 | 0.183 |

- Flicker is 19% lower, and lower on all 48 views. It is 11 to 27% above Packed's, and below
  CORTAO's on 35 views.
- **It costs 8 ms and 2.1% more error.** The first rule, at most 2 ms and 1%, could not be met on
  used views. The rule set before these views existed was 15% less flicker, below CORTAO's mean in
  three scenes, 8 ms, and 2% more error. It passes all but the last, by 0.1 points.
- On 24 new synthetic scenes flicker is 15.6% lower, and error 2.5% lower.
- With `fade`, flicker is 19% lower and error 2.6% higher. It then beats CORTAO on 9, 6, 12 and 6
  views, against 9, 9, 12 and 8 for 1 slice.
- It saves little over history, which takes about 98 ms and flickers far less. Use history where
  there is a velocity texture.
- No gain: 32 directions in place of 8, less random spacing along the ray, looser plane weights,
  and higher shares for hidden directions. Averaging each direction on its own first gave 2 to 4%,
  not enough for the added code.

Numbers and cameras: [fast-flicker.json](fast-flicker.json).

## Memory

Counted from every GPU texture each method creates on `/compare`, less the scene alone.
Megabytes of 10^6 bytes. A driver may pad them.

| Method | 1080p | 720p | What it is at 1080p |
|---|---:|---:|---|
| Packed | 4.15 | 1.84 | Four tile textures, and AO at full size |
| Packed, no AO texture | 2.07 | 0.92 | The four tile textures |
| Packed, wider frame | 13.47 | 6.14 | 4.59 of AO, 8.88 for the larger scene textures |
| Packed, history | 14.52 | 6.45 | 6.22 of AO, 8.29 for velocity |
| HorizonAO | 7.27 | 3.81 | 6.22 of AO, 1.05 of blue noise |
| CORTAO | 8.85 | 3.95 | |
| CORTAO, history | 17.14 | 7.64 | 8.29 of it is history |
| N8AO | 66.42 | 29.56 | Full size. Draws its own picture too |
| GTAO | 26.97 | 12.00 | 2.09 is GTAO. The rest is our target for its denoiser |
| SSAO | 24.88 | 11.06 | All of it is our target |

- `inline: true` works AO out in the app's own shader. Every pixel is within the 8-bit
  rounding of the texture it replaces, with and without history and the wider frame, on
  three views at two sizes. It took about 2% less time on a software renderer. With
  history it holds 4.15 at 1080p instead of 6.22.
- GTAO and SSAO also store less if their filter runs in the app's last pass. `/compare`
  keeps their result in a texture with depth, at three.js's default format.
- An app that already has velocity, for TAA say, pays 6.22 for history. Store it as
  `RGFormat`: with the default four channels it takes 16.59.
- Packed's textures match `estimateVbaoPackedBytes` exactly. `estimateVbaoDefaultBytes`
  leaves out the blue noise.
- A resize and back returns every method to the same size.
- Making and dropping Packed 30 times, or drawing 1200 frames, leaves no textures behind.
  The few small buffers left are the same without any AO.
- JavaScript memory grew by 0.9 MB over 2800 frames with Packed, 0.8 MB without any AO.

Per-texture lists are in [memory.json](memory.json). To run it again, start the demo and use
`node memory.mjs`, with `CHROME` and `URL` set if needed.

## Wider frame

`GuardBandPassNode` draws the scene a little past each screen edge. Packed reads that
depth, traces only the screen and one ring of tiles, and returns AO at screen size. The
picture keeps its pixels. RMSE on the ten valid challenge views, hard radius:

| Margin on each side | New views | Old three views | Extra pixels at 1080p | Change over a 6° turn |
|---|---:|---:|---:|---:|
| None | 0.108 | 0.155 | 0 | 0.031 |
| 5%, used on `/compare` | 0.102 | 0.149 | 21% | 0.027 |
| 10% | 0.098 | 0.146 | 44% | 0.026 |

- 5% beats no margin on all ten views. CORTAO changes by 0.027 over the same turn.
- With no margin the output is identical to before.
- At 640×360 on a software renderer, 5% added 20 ms to Packed's 125 ms and 10 to 35 ms
  to drawing the scene, 6 to 8% of the whole frame. Not a GPU result.
- Counting what lies past the wider frame as 10% blocked still helps a little for
  hard-radius AO (0.102 against 0.105 without). On a blank wall it still adds some
  shading that moves with the camera (0.010 against 0.003).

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
