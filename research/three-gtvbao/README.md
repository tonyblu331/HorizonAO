# three-gtvbao

Packed against [three-gtvbao](https://github.com/norio/three-gtvbao) 0.4.0, the closest
existing library: GT-VBAO for three.js WebGPU.

**No overall win. At equal time the two are about even, with Packed slightly lower in seven
of eight averages. At about 3.5 times Packed's time, three-gtvbao's tuned High preset is more accurate in
most scenes. Against its published settings Packed is more accurate with a hard radius, but
flickers more than its High preset.**

## Results

Mean error (RMSE) against ray tracing, 12 new views per scene, lower is better. 640×360,
1.25 m radius, one frame, no history, no contrast. In brackets: views out of 12 where
Packed is better.

| Hard radius | Time | Bistro | Sponza | San Miguel | Power Plant |
|---|---:|---:|---:|---:|---:|
| **Packed** | 134 ms | 0.115 | 0.110 | 0.118 | 0.124 |
| three-gtvbao High, tuned | 475 ms | **0.103 (1)** | 0.109 (5) | **0.107 (3)** | 0.124 (5) |
| three-gtvbao, tuned, equal time | 134 ms | 0.120 (8) | 0.112 (6) | 0.123 (10) | 0.131 (6) |
| three-gtvbao Low, tuned | 79 ms | 0.125 (11) | 0.121 (10) | 0.134 (12) | 0.139 (12) |
| three-gtvbao High, its settings | 485 ms | 0.126 (7) | 0.128 (8) | 0.141 (11) | 0.162 (12) |
| three-gtvbao Low, its settings | 80 ms | 0.140 (12) | 0.137 (9) | 0.155 (12) | 0.168 (12) |
| CORTAO | 56 ms | 0.145 (12) | 0.134 (9) | 0.163 (12) | 0.172 (12) |
| CORTAO, full resolution | 259 ms | 0.131 (12) | 0.130 (9) | 0.151 (12) | 0.165 (11) |

| Fades by 1 − d/r | Time | Bistro | Sponza | San Miguel | Power Plant |
|---|---:|---:|---:|---:|---:|
| Packed, fade 1 | 137 ms | 0.101 | 0.069 | 0.101 | 0.090 |
| **three-gtvbao High, tuned** | 483 ms | **0.090 (1)** | **0.062 (2)** | **0.082 (1)** | **0.076 (0)** |
| three-gtvbao, tuned, equal time | 128 ms | 0.104 (8) | 0.070 (7) | 0.102 (8) | 0.087 (4) |
| three-gtvbao Low, tuned | 80 ms | 0.102 (7) | 0.071 (8) | 0.103 (8) | 0.090 (5) |
| three-gtvbao High, its settings | 485 ms | 0.091 (2) | 0.064 (3) | 0.087 (1) | 0.077 (0) |
| three-gtvbao Low, its settings | 80 ms | 0.103 (7) | 0.071 (7) | 0.107 (12) | 0.091 (6) |
| CORTAO | 56 ms | 0.113 (11) | 0.074 (9) | 0.116 (12) | 0.094 (5) |
| CORTAO, full resolution, tuned | not run | 0.098 (3) | 0.066 (4) | 0.104 (10) | 0.086 (3) |

| Flicker ×1000 while moving, hard radius | Bistro | Sponza | San Miguel | Power Plant |
|---|---:|---:|---:|---:|
| Packed | 9.6 | 4.4 | 10.1 | 9.5 |
| three-gtvbao High, tuned | 9.2 | 6.2 | 10.4 | 10.2 |
| three-gtvbao, tuned, equal time | 10.8 | 5.4 | 12.3 | 9.1 |
| three-gtvbao Low, tuned | 12.3 | 6.6 | 14.1 | 11.0 |
| three-gtvbao High, its settings | 5.8 | 3.0 | 6.1 | 4.6 |
| three-gtvbao Low, its settings | 9.0 | 4.1 | 10.2 | 6.6 |

## What this says

The pass rule was written first: a lead needs a lower mean and at least 9 of 12 views, in
at least three scenes, and no scene lost.

- **High, tuned, beats Packed with the fade** in all four scenes; Packed has 12 to 22% more error. With a
  hard radius it wins two scenes and ties two.
- **Equal time is a tie.** With a hard radius Packed's mean is 1 to 5% lower in every scene,
  but only San Miguel passes the rule. With the fade no scene does.
- **Low, tuned, costs 0.6 times as much.** Packed leads it in all four scenes with a hard
  radius. With the fade they are even, so Low is the better value there.
- **Thin objects with a hard radius** follow the same pattern: High, tuned, has less error
  near them in all four scenes. At equal time it is mixed: Packed is better in three
  scenes and three-gtvbao in Sponza.
- High's published settings flicker least, on all 48 views. Part of that is weaker AO: it is
  too light by 0.05 to 0.10 on average against a hard radius.

These times are from a CPU running WebGPU. A GPU may change the ratios, and that is NOT RUN.

## Method

- The package ran unmodified, wired as its README describes for use without temporal
  anti-aliasing: depth levels, its denoiser and, at half resolution, its depth-aware
  upsample. Intensity 1. Its temporal presets were not tested.
- "Its settings" keeps a "No Temporal" preset but switches the radius to world space at
  1.25 m. With its own screen-space radius the hard error is 0.114, 0.127, 0.137 and 0.156
  for High and 0.129, 0.135, 0.151 and 0.163 for Low. That radius is a different size at
  each depth, so it is not a like-for-like row.
- "Tuned" was picked on 24 views used before, in Bistro and Sponza, separately for each
  table: radius, thickness and denoise width. For a hard radius that is radius 2.5,
  thickness 1, denoise 1. For the fade it is 1.48 and 0.2 (High), 1.75 and 0.35 (Low),
  denoise 1. Its last step falls short of the radius it is given, so larger values are fair.
- The equal-time row was added after the timing run and before any test score was read:
  half resolution, 3 slices × 12 steps for a hard radius and 4 × 8 for the fade.
- Packed kept its defaults. It was tuned earlier on Bistro, and its fade on Bistro and
  Sponza. San Miguel and Power Plant were never used for tuning by either.
- The denoiser's noise texture is random on each start. That moves a pixel by about 0.003.

Per-view numbers and cameras are in [results.json](results.json).

## Credits

three-gtvbao is MIT licensed and is not stored here. GT-VBAO is by Mirko Salm. Scene credits
and licences are in the [prior-art note](../prior-art/README.md) and the
[XeGTAO note](../xegtao/README.md).
