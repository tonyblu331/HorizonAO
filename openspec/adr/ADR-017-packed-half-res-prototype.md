# ADR-017: Packed Half-Res Prototype

## Status

Proposed. Opt-in only. `VBAONode` and its defaults do not change.

## Context

The default half-res path has two costs that limit it: noise and banding from too few directions per pixel, and one depth read per sample. Any fix must not add memory and must not use a neural net.

## Decision

Add `VBAOPackedNode` beside `VBAONode`.

1. Pack 16 half-res depths into one RGBA32Uint texel.
2. Trace 2 slices x 10 steps per half-res pixel, rotated over a 4x4 block. That is 40 samples against 48 for 3x8. Count directions hidden behind a surface as 70% blocked, or 10% if a later sample shows them in the open, and directions past the screen edge as 10% blocked.
3. Blend the 16 rotations at half res in a centered 5x5 window whose border counts half, held to each pixel's own plane and facing. The trace pass writes 16 normals of 8 bits into a second RGBA32Uint texel for this. The blend writes one more RGBA32Uint texel per 16 pixels.
4. Upsample from the four nearest half-res pixels, weighed by plane, depth and facing.
5. Optionally read depth and normals from a wider frame (`guardBand`, drawn by `GuardBandPassNode`). AO keeps the screen's size. Off by default, since the app must draw the wider frame.
6. Optionally let AO fade with distance (`fade`, 0 to 1): a hit at distance d blocks `1 - fade * d / radius` of its directions. Samples go outward, so the first to cover a sector is its nearest hit, and needs no extra storage. This defines which AO is computed, and is not a curve on the result. Off by default, with its own shader, so the default output is unchanged.
7. Optionally run faster (`fast`): trace only the even half of a checkerboard, 1 slice x 12 steps, and blend over 9x9 pixels. Those pixels hold 8 evenly spaced rotations, and each counts four times in the window. A tile keeps the full trace and the 5x5 blend if one of its pixels is over 2% nearer or deeper than both sides of it in its row or column. Without history the checkerboard gets 2 slices x 8 steps, with samples 1.5 times thicker. Off by default.
8. Default to contrast 1. A contrast curve is a look, never part of a score.

## Memory

| Output | Default | Packed |
| --- | ---: | ---: |
| 1280x720 | 2.76 MB | 1.84 MB |
| 1920x1080 | 6.22 MB | 4.15 MB |
| 2560x1440 | 11.06 MB | 7.37 MB |

Both include the final texture: R16F for the default, R8 for packed. Packed AO is stored in 8 bits before the upsample anyway. A unit test fails if packed ever reaches the default.

With `inline: true` there is no final texture, and packed holds half: 0.92, 2.07 and 3.69 MB. The upsample runs in the app's shader instead. It is off by default, because every shader that reads AO then repeats the upsample, and AO cannot be blurred or sampled at other places. That shader must cover the whole screen.

## Trade-offs

- No receiver confidence, so softness and polish stay on `VBAONode`. History is opt-in, see ADR-018.
- Perspective cameras only.
- Uses the projected-area kernel, so the look differs from the default at equal settings.
- Each packed read is 128 bits against 32 for a depth read.
- Normals in the blend cost 4 bytes per 16 full-res pixels. Without them, faces of thin slats bleed into each other. See `research/contact`.
- These shares are averages, not facts about a scene. Ray tracing Bistro gave 78%, 18% and 15 to 20%. Telling the first two apart lowered error on unseen views, raised flicker by 3 to 14% depending on the scene (a centered blend window took back 5 to 6%), and is slightly worse if AO should fade linearly with distance. See `research/bistro`. Open scenes have nothing past the screen edge, so a larger value there made the synthetic scenes worse.
- The blend first ran at full res with 25 taps and was the most expensive pass in software. At half res, packed takes about 40% less time there. Thin-object error on unseen scenes rises about 4%. See `research/contact`.
- One slice of 20 steps was cheaper still and scored as well on Bistro. It was rejected because thin-object error on unseen scenes rose 19%.
- `fast` takes about 30% less software time. On 48 unseen real views error rises 3.0%, and flicker 40 to 61% unless history is on, which is why it is not the default. On unseen synthetic slats and rails, thin-object error rises 4.3%, against 20.4% without the thin test, which costs about 9 ms of 84. See `research/bistro`.
- Those figures are for 1 slice. 2 slices, used without history, cut flicker by 19% on 48 other views, to 11 to 27% above Packed's, for 8 ms and 2.1% more error.
- The blend decodes each depth around a tile once into shader memory, 0.5 KB, or 1.2 KB with `fast`. That cut its software time by a third with the same picture. Real GPUs are not timed.
- A 5% margin per side raises memory at 1080p to 4.59 MB, plus 21% on the app's own scene targets. It lowered error on ten new Bistro views by 6% and change over a camera turn by 13%. See `research/bistro`.
- With `fade`, a hidden blocker is taken to be 0.6 radii away, as its real distance is unknown. Left unfaded, it darkened Sponza's vaults behind nearer arches. It adds 2 to 4% time in software. See `research/xegtao`.
- Thin rails can leave faint repeated lines in their shadow.
- Sets `isDataTexture` on two render targets, because three r184 binds integer textures only for data textures.

## Gates

| Gate | Status |
| --- | --- |
| Real shader beats default on ray-traced scenes | PASS, see `research/packed-ao` |
| Real shader beats default with the projected-area kernel | PASS, same place |
| Thin objects beat default on unseen scenes, contrast 1 | PASS, see `research/contact` |
| Less memory than default | PASS |
| GPU time at 1080p on real hardware | **PENDING**, `/packed.html` |
| Museum, Sponza and City captures | **PENDING** |

Reject if real hardware shows it slower than the default at 1080p.
