# Prior art for Packed

Searched 2027-01-01. Question: which ideas in `VBAOPackedNode` can be called new?
Not finding a match does not prove there is none.

| Idea in Packed | Closest earlier work | Verdict |
| --- | --- | --- |
| 32-sector visibility mask | Therrien, Levesque, Gilet 2023 [1] | Not new |
| Sectors with equal cosine weight | GT-VBAO by Mirko Salm [2], shipped for three.js WebGPU in `three-gtvbao` [3]; GMod-SSGI [4] | Not new |
| 4x4 sample pattern, surface-aware filter, half-size AO with upsampling | cortao.js [5]; NVIDIA `gl_ssao` [6] | Not new |
| Clamped frame history | `three-gtvbao` clamps to the 3x3 neighbourhood [3]; Packed clamps by rotation spread | Small twist |
| Distance fade on newly covered sectors | [1], Algorithm 1 counts newly covered sectors, but for bounced light; its AO is a plain count | Small extension |
| 16 half-size depths in one RGBA32Uint texel | CORTAO packs one depth and normal in 32 bits [7]; `gl_ssao` splits depth into 16 layers [6] | No match found; engineering |
| Hidden and passed shares | MiniEngine's 50% rule [8], see below | No exact match found, but [no better than 50%](#the-50-test) |

## Hidden and passed shares

Packed counts a direction that goes behind a surface's assumed thickness as 70% blocked if it
stays hidden, and 10% if a later sample shows it in the open. The shares come from ray tracing.

What limits the claim:

- **MiniEngine** [8] tests samples in opposite pairs. When either sample is far enough in front of
  the sampling sphere, the pair counts as 50% open, whatever the other shows. Counting unknown
  directions as partly blocked is therefore not new.
- **XeGTAO** [9] tunes its settings against ray-traced references. Calibration alone is not new.
- **Stochastic-depth AO** [10, 11] fills hidden areas with extra depth samples. Packed has one
  depth buffer and only estimates.
- **Ray marching behind surfaces** [12] skips hits beyond the thickness and carries on, but does not
  turn that into a blocked share.

What may be new: shares measured per direction inside a visibility mask, split by whether the
direction comes back into view, from a single depth buffer. [1] names a better per-pixel thickness
guess as future work. New is not the same as useful, as the next test shows.

## The 50% test

Is the split worth having, or does one flat share do as well? Only the two shares changed. The
rules were written first. "Best flat" is one number tuned on views already used (0.42 for a hard
radius, 0.62 with the fade); it got Sponza views to tune on, which the split never did. Then 12
fresh views per scene were scored once.

| RMSE, lower is better | Split 70% / 10% | Flat 50% | Best flat | No share |
|---|---:|---:|---:|---:|
| Bistro, hard radius | 0.0988 | 0.0996 | 0.1000 | 0.1095 |
| Sponza, hard radius | 0.1080 | 0.1050 | 0.1043 | 0.1086 |
| Bistro, 1 - d/r fade | 0.0843 | 0.0841 | 0.0835 | 0.0884 |
| Sponza, 1 - d/r fade | 0.0752 | 0.0746 | 0.0747 | 0.0766 |

- **The split fails.** With the hard radius it had to win 9 of 12 views in both scenes. Against
  flat 50% it wins 8 in Bistro, by 0.8%, which is within noise, and 5 in Sponza, where it is 2.8%
  worse.
- **Counting hidden directions at all helps clearly in Bistro** (10% with a hard radius), but not
  reliably in Sponza. MiniEngine's rule already covers that idea.
- **Other splits would not have saved it.** On the tuning views, the best pair of shares for both
  scenes together beat flat 50% by under 1%.

Numbers and cameras: [flat-share.json](flat-share.json).

### Thin objects and flicker

Flat 50% is not a safe replacement either. Rules were written first: it holds up if it is at most
2% worse than the split everywhere. Hard radius, flat 50% against the split, with 95% intervals:

| Lower is better | Split | Flat 50% | Change | Verdict |
|---|---:|---:|---:|---|
| Thin objects, 24 synthetic scenes | 0.1028 | 0.1190 | +15.8% (11.4 to 20.6) | fails |
| Thin objects, Bistro | 0.1436 | 0.1460 | +1.6% (-1.1 to 4.4) | holds |
| Thin objects, Sponza | 0.1222 | 0.1188 | -2.8% (-4.5 to -1.1) | holds, better |
| Flicker, synthetic | 0.0189 | 0.0188 | -0.8% (-2.0 to 0.4) | holds |
| Flicker x1000, Bistro | 6.78 | 6.83 | +0.7% (-1.7 to 3.4) | holds |
| Flicker x1000, Sponza | 4.81 | 4.78 | -0.8% (-1.6 to 0.1) | holds |
| Flicker x1000 near thin objects, Bistro | 17.1 | 17.1 | +0.2% (-2.7 to 2.8) | holds |
| Flicker x1000 near thin objects, Sponza | 9.26 | 9.62 | +4.0% (0.8 to 7.8) | fails |

- **The split stays.** In the synthetic scenes, full of slats and railings, it wins on 22 of 24 near
  thin objects and on all 24 overall (flat is 13% worse).
- **A better flat number does not fix that.** Fitted afterwards on those same scenes, the best one
  reaches 0.115 near thin objects with all pixels pooled, against 0.099 for the split.
- **Caution:** the split's values were picked partly on other scenes from the same generator. The
  gain has not shown up in Bistro or Sponza, and hardly in [two more real
  scenes](#two-more-real-scenes), so it is not a general result.
- With the 1 - d/r fade, Bistro and Sponza differ by under 2.3% on every row.
- Thin areas come from ray-traced positions: near an object under 10 pixels wide that stands at
  least 0.1 m in front. Four Bistro views have none and are left out.
- Not tested: the time saved by dropping the split.

Per-view numbers: [thin-flicker.json](thin-flicker.json).

### Two more real scenes

Does the synthetic gain show up in real scenes full of thin objects? San Miguel (iron chairs,
railings, lamps) and the UNC Power Plant (pipes, girders, stairs) were new to Packed. Rules were
written first: a win needs flat 50% to be over 2% worse near thin objects, an interval above 0, and
the split better on 75% of views. The general claim needed a win in both.

| Error near thin objects, hard radius | Split | Flat 50% | Change | Split better on | Verdict |
|---|---:|---:|---:|---:|---|
| San Miguel | 0.1574 | 0.1609 | +2.3% (0.5 to 4.3) | 7 of 11 | tie |
| Power Plant | 0.1555 | 0.1632 | +5.0% (-0.3 to 12.3) | 8 of 12 | tie |

- **Two ties, so no general claim.** The split leans ahead in both, but by little. One Power Plant
  view with few thin pixels makes most of that gap; without it, the change is +1.6%.
- **Whole image, hard radius:** flat is 1.6% worse in San Miguel (0.6 to 2.6) and 2.4% worse in
  Power Plant (0.0 to 4.8).
- **With the 1 - d/r fade** it is even: near thin objects, flat is 1.4% better in San Miguel and 1.3%
  worse in Power Plant, where the interval spans 0.
- **Flicker:** flat is 1.8% higher in San Miguel over the whole image; the rest is within noise.
- **Some share is clearly worth having.** With none, error near thin objects rises 21% and 24%.
- Same score code as above. The Power Plant views start at random heights, as its walkways are
  stacked. Cut-out foliage blocks rays and is not scored.

Numbers and cameras: [third-scene.json](third-scene.json). The meshes are not in this repository:
San Miguel, by Guillermo M. Leal Llaguno, is free for research and education with attribution; the
Power Plant, from the University of North Carolina at Chapel Hill, allows no commercial use. Both
come from the [McGuire Computer Graphics Archive](https://casual-effects.com/data).

## Still open

1. Flat 50% against the split: DONE. A clear win in the synthetic scenes only; about even
   in four real ones. The general claim falls.
2. Compare directly with `three-gtvbao`: DONE, [about even at equal time](../three-gtvbao/README.md),
   and its slower tuned High preset is more accurate. MiniEngine: NOT RUN.
3. Time it on real GPUs. NOT RUN.
4. Read US patent 8698805 B1 (volumetric obscurance), which discusses what lies behind a depth
   sample. The page could not be opened.

No idea found here would carry a paper alone. What remains is an engineering write-up: the packed
pipeline, its cost, and a fair comparison, including this negative result.

## Not read

The patent above; the original GT-VBAO Shadertoy (judged from the three.js port); the ARK.KRA VBAO
plugin for Unreal; BeamNG's lighting docs; EA SEED's coverage bitmask talk. [10] was not opened
either, and is described from [11] and the EGSR 2022 follow-up [13].

## Sources

1. Therrien, Levesque, Gilet. *Screen Space Indirect Lighting with Visibility Bitmask*, 2023. [arXiv:2301.11376](https://arxiv.org/abs/2301.11376)
2. Mirko Salm. GT-VBAO, CC0 / MIT. [Shadertoy](https://www.shadertoy.com/view/XXGSDd)
3. [three-gtvbao](https://github.com/norio/three-gtvbao), MIT
4. [GMod-SSGI](https://github.com/Geppetto-s-Puppet/GMod-SSGI)
5. [cortao.js](https://github.com/nilo-technologies/cortao.js), MIT
6. [NVIDIA gl_ssao](https://github.com/nvpro-samples/gl_ssao)
7. Daniel Isheden. [CORTAO](https://github.com/theagentd/CORTAO), 2026
8. Microsoft MiniEngine, `TestSamplePair` in [AoRenderCS.hlsli](https://github.com/microsoft/DirectX-Graphics-Samples/blob/master/MiniEngine/Core/Shaders/AoRenderCS.hlsli)
9. Intel [XeGTAO](https://github.com/GameTechDev/XeGTAO)
10. Vermeer, Scandolo, Eisemann. *Stochastic-Depth Ambient Occlusion*, 2021. [doi:10.1145/3451268](https://dl.acm.org/doi/10.1145/3451268)
11. Brüll, Kern, Grosch. *Ray Traced Stochastic Depth Map for Ambient Occlusion*, EGSR 2024. doi:10.2312/sr.20241160
12. h3r2tic. [Depth buffer ray marching](https://gist.github.com/h3r2tic/9c8356bdaefbe80b1a22ae0aaee192db)
13. Brüll, Kern, Grosch. *Stenciled Volumetric Ambient Occlusion*, EGSR 2022
