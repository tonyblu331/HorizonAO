# Packed half-res AO

Compares `VBAOPackedNode` with the default `VBAONode` path on ray-traced scenes, through the real WebGPU shaders.

```sh
CHROME=/path/to/chrome node research/packed-ao/run.mjs default
CHROME=/path/to/chrome node research/packed-ao/run.mjs packed
```

- `default`: `VBAONode` as shipped, 3 slices x 8 samples at half res
- `snap`: default plus samples snapped to their texel
- `area`: default plus the projected-area kernel, which also snaps
- `packed`: `VBAOPackedNode`

Eight scenes, 384x216, three camera steps each. Radius 1, contrast 1, everything else at its default. The seeds were drawn after the design was fixed on other scenes. Lower is better.

| Mode | Overall | Thin objects | Depth edges | Flicker |
| --- | ---: | ---: | ---: | ---: |
| default | 0.1715 | 0.2357 | 0.2296 | 0.0548 |
| area | 0.1542 | 0.1631 | 0.1978 | 0.0556 |
| packed | 0.1106 | 0.1376 | 0.1730 | 0.0156 |

`scene.cpp` writes depth, normals and ray-traced AO. `score.cpp` compares. The scores say nothing about speed.
Open `/packed.html` in the demo to time both modes on a real GPU.
