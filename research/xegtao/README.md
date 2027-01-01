# XeGTAO and Sponza

Packed against Intel's [XeGTAO](https://github.com/GameTechDev/XeGTAO), on Bistro and on a
second scene that none of our tuning had seen: Khronos's Sponza.

**With a hard radius Packed has the lowest error on both scenes. If AO should fade with
distance, CORTAO did better. Packed's new `fade` closes that gap at equal time, see
[Distance fade](#distance-fade).**

Later, [three-gtvbao](../three-gtvbao/README.md) matched Packed at equal time and beat it at
higher cost. It is not in the tables below.

## Results

Mean error (RMSE) against ray tracing over 12 views per scene, lower is better. 640×360,
1.25 m radius, no contrast. In brackets: views out of 12 where Packed is better.

| Hard radius | Bistro | Sponza |
|---|---:|---:|
| **Packed** | **0.125** | **0.118** |
| XeGTAO, tuned | 0.145 (12) | 0.147 (12) |
| XeGTAO, its curve off | 0.173 (12) | 0.167 (12) |
| CORTAO | 0.165 (12) | 0.145 (12) |
| CORTAO, full resolution | 0.149 (12) | 0.139 (11) |
| GTAO | 0.170 (12) | 0.163 (12) |
| HorizonAO | 0.203 (12) | 0.175 (12) |
| N8AO | 0.228 (12) | 0.193 (12) |
| SSAO | 0.262 (12) | 0.226 (12) |

| Fades by 1 − d/r | Bistro | Sponza |
|---|---:|---:|
| Packed | 0.118 | 0.110 |
| XeGTAO, tuned | 0.120 (4) | 0.122 (11) |
| XeGTAO, its curve off | 0.116 (5) | 0.099 (3) |
| CORTAO | 0.125 (8) | 0.083 (1) |
| **CORTAO, full resolution** | **0.110 (3)** | **0.075 (0)** |
| GTAO | 0.118 (5) | 0.098 (2) |

With the gentler 1 − (d/r)² fade, Packed leads in Bistro (0.116, CORTAO at full resolution
0.122) and CORTAO leads in Sponza (0.094 and 0.102, Packed 0.105).

As shipped, XeGTAO applies a power of 2.2 to its result. That is a contrast curve, so it
is not in the tables. With it, hard-radius error is 0.136 in Bistro and 0.142 in Sponza,
still above Packed on 23 of 24 views.

| Flicker ×1000 while moving | Bistro | Sponza |
|---|---:|---:|
| Packed | 10.2 | 5.3 |
| XeGTAO, its curve off | 10.8 | 6.4 |
| XeGTAO, tuned | 14.1 | 10.3 |
| CORTAO | 14.3 | 8.9 |
| GTAO | 7.8 | 3.8 |

| Software time | 640×360 | 1280×720 |
|---|---:|---:|
| CORTAO | 57 ms | 222 ms |
| XeGTAO | 95 ms | 385 ms |
| Packed | 135 ms | 523 ms |
| GTAO | 201 ms | 835 ms |

More samples do not close the gap: XeGTAO Ultra takes 201 ms and, tuned, scores 0.143 and
0.146. These are times on a CPU. A GPU may order them differently, and that is not
measured yet.

## Distance fade

`VBAOPackedNode` now has `fade`. At 1, a hit at distance d blocks 1 − d/r of its
directions. These are 12 new views per scene, scored once, against ray tracing with the
same fade. In brackets: views out of 12 where faded Packed is better.

| Fades by 1 − d/r | Bistro | Sponza | Software time |
|---|---:|---:|---:|
| **Packed, fade 1** | 0.107 | 0.080 | 138 ms |
| Packed, hard radius | 0.116 (9) | 0.115 (12) | 134 ms |
| CORTAO | 0.118 (11) | 0.085 (10) | 57 ms |
| CORTAO, tuned, near equal time | 0.109 (10) | 0.080 (5) | 131 ms |
| CORTAO, full resolution | 0.103 (2) | 0.078 (4) | 265 ms |
| CORTAO, full resolution, tuned | **0.102 (3)** | **0.076 (4)** | not run |
| XeGTAO, tuned for this fade | 0.107 (7) | 0.100 (12) | 89 ms |
| GTAO | 0.112 (9) | 0.101 (12) | 201 ms |

- Faded Packed beats CORTAO's defaults, and is about level with it at equal time. CORTAO
  at full resolution is still a little better, for about twice the time.
- XeGTAO is level in Bistro and behind in Sponza.
- Flicker ×1000 falls from 9.5 to 7.5 in Bistro and from 4.9 to 3.7 in Sponza.
- Use the fade only if that is the AO you want. Against a hard radius it is worse: 0.157
  against 0.116 in Bistro.
- No more memory. Without `fade` every pixel is the same as before, on 12 views.

**The first version failed in Sponza.** Tuned on Bistro alone, it kept full strength for
blockers it could not see, and darkened vaults behind nearer arches: 0.090 against 0.085
for CORTAO. Taking such blockers to be 0.6 radii away fixed that. The value was picked on
Bistro and Sponza views, so Sponza is no longer an unseen scene for the fade. Both rounds
are in [fade.json](fade.json).

CORTAO was tuned with its radius (0.6 to 1.25 times) and sample count, XeGTAO with its
radius, falloff and depth level, on the 12 Bistro training views.

## Method

- `xegtao.js` is a port of Intel's three shaders: depth levels, main pass, denoiser. It
  uses 32-bit depth, the same normals as the other methods, and no temporal noise. It has
  not been compared with Intel's own build.
- "Tuned" means High quality with radius multiplier 1.457, falloff range 0.05 and depth
  level offset 30. It had the lowest hard-radius error of 37 High settings on the 12
  Bistro training views, the ones Packed was tuned on.
- The Sponza views came from the same picker as Bistro's, with a new seed, and were scored
  once. The Bistro test views had been scored before, but never tuned on.
- Packed was not changed for the first tables. The pass rule, lower mean and at least 9 of 12 views, was written
  before the first run.
- Alpha-masked surfaces are left out of the score. Sponza was drawn without normal maps, so
  the shading normals match the traced geometry.

Per-view numbers and cameras are in [results.json](results.json).

## Credits

XeGTAO is by Intel, [MIT](LICENSE-XeGTAO.txt). Sponza is by Crytek, Alexandre Pestana,
Morgan McGuire and Khronos, under the Cryengine Limited License Agreement. It is not
stored here.
