# Push against redrawn depth maps, on a GPU

```sh
node research/oracle/gpu/serve.mjs
```

Open the printed address in a current Chrome or Edge and keep the tab in front.
The page prints timings, error and PASS or FAIL.

Both methods answer the same question: which of a surface point's directions do
the movers block within distance 1. 64 world directions are shared, and each
surface uses up to 32 above it. Static geometry is left out because it is the
same constant for both.

- **Push:** a compute pass lists the surfaces each mover can affect, then movers
  are drawn twice, old and new, into one counter per point and direction. A
  point's AO count changes only when a counter leaves or reaches zero.
- **Depth maps:** movers are redrawn once per direction, nearest and farthest
  depth, and every point looks up every direction. Run at 2048 and 4096.

WebGPU has no hardware ray tracing, so the third method in `../NOTE.md` is absent.

## Rule, written before any timing run

At spacing 0.025 and 0.0125, speed 1 and 0.25:

- push GPU time is less than half the depth-map time at 2048, and
- push gets at most 1% wrong of the rays that movers block.

All four cases must hold. The rule in the note said "1% of rays". Movers block so
few of all rays that an empty answer would pass it, so errors are counted against
blocked rays. The page prints the share of all rays too.

`data.bin.gz` holds the scene and reference answers: `../push.cpp export`.
