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
| Hidden and passed shares | MiniEngine's 50% rule [8], see below | No exact match found; best candidate |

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

What may still be new: shares measured per direction inside a visibility mask, split by whether the
direction comes back into view, from a single depth buffer. [1] names a better per-pixel thickness
guess as future work.

## Before claiming it

1. Replace 70% / 10% with a flat 50%. If that does as well, the claim falls. NOT RUN.
2. Compare directly with `three-gtvbao` and MiniEngine. NOT RUN.
3. Time it on real GPUs, and score a scene never used for tuning. NOT RUN.
4. Read US patent 8698805 B1 (volumetric obscurance), which discusses what lies behind a depth
   sample. The page could not be opened.

Scope, if these hold: a short paper, a poster or a JCGT article. Too small for a main-track paper.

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
