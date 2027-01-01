# ADR-018: Opt-In History for Packed AO

## Status

Accepted as experimental, off by default. Amends ADR-014.

## Context

Most of Packed's flicker comes from having few directions per pixel. More directions in one
frame cost too much. ADR-014 rejects history that relies on camera motion alone, and asks
for host velocity, explicit rejection, and evidence under camera motion, object motion and
disocclusion.

## Decision

`VBAOPackedNode` takes an optional `velocity` texture from the app's scene pass. With it, the
blend pass merges each half-res pixel with previous frames.

1. Velocity gives the old position. The camera's matrices give the depth it should have had.
2. Each of the four old pixels there must lie on the same plane, within 1.2% of the depth
   in last frame's own depth tiles. If under a tenth of their weight passes, history restarts.
3. History may stray from this frame by at most 0.185 standard deviations of the 16 rotations,
   plus 0.01. So AO follows an object that moves away.
4. The mix is a running mean of up to 12 frames.
5. History counts as one frame where a change in AO is real, not sampling noise. That is
   where a pixel moves under 0.05 pixels on screen, or where a surface moves by itself:
   over 0.1 pixels from the camera's own motion, or 0.3% of depth off its plane.
6. A new size restarts history. `resetHistory()` does so on request.

History is 16 bits per half-res pixel: 12 of AO, 4 of frame count.

## Against ADR-014

| It asks for | Answer |
| --- | --- |
| Host velocity | Required. Without it there is no history |
| Previous depth from the host | Not met. Packed keeps its own depth tiles, 0.5 MB at 1080p. A host copy takes 8.3 MB |
| Previous normals | Not used. The plane test needs only this frame's normal |
| Camera motion | Flicker down 54% on twelve unseen views, error not higher |
| Object motion | Error near a moving box not higher. On and around a skinned walker, and a box moving in depth, up 0.8% at most |
| TAA jitter | Flicker down 36% with a still camera, 52% moving. Velocity must leave jitter out, as `TRAANode` does |
| Disocclusion and reset | A hard cut without a reset matches a single frame on three views |
| Rejection diagnostics | Not met. There is no debug view of why history was dropped |
| Same-cost control | Three times the directions cut flicker 23% at several times the cost |

## Consequences

- Without `velocity`, output is bit-identical and nothing extra is allocated.
- With it, memory at 1080p goes from 4.15 to 6.22 MB, the same as the default path. The
  app's velocity target comes on top: 8.29 MB as `RGFormat`, 16.59 MB by default.
- AO takes about 7% longer on a software renderer. GPU timing is pending.
- AO may still lag for a few frames near fast objects. In the worst tuning runs, with a
  moving camera, error around a box moving in depth rose about 3%.
- The camera is read after the first draw, because that draw is what runs the scene pass.
  Reading it earlier compared `GuardBandPassNode`'s camera with itself.
- Moving surfaces, and the few frames after the camera starts, get less of the flicker gain.
- `VBAOTemporalAccumulateNode` and `VBAOVelocityTemporalNode` are unchanged and stay under
  ADR-014.
