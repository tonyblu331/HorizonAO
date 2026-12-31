/**
 * `@horizonao/core` — VBAO (Visibility-Bitmask Ambient Occlusion) for TSL/WebGPU.
 *
 * The package name is historical (R1 rename scope; see ADR-007). The
 * source-level public node is `VBAONode`. The legacy `HorizonAoNode` and
 * its signed-horizon kernel have been removed from active source and
 * archived under `packages/horizon-ao/archive/`.
 */

export { VBAONode, vbao } from './VBAONode'
export {
  VBAOPackedNode,
  estimateVbaoDefaultBytes,
  estimateVbaoPackedBytes,
  vbaoPacked,
} from './VBAOPackedNode'
export type { VBAOPackedNodeOptions } from './VBAOPackedNode'
export { GuardBandPassNode, guardBandPass } from './GuardBandPassNode'
export { VBAOTemporalAccumulateNode } from './VBAOTemporalAccumulateNode'
export { VBAO_TEMPORAL_PRESETS, resolveTemporalPreset } from './vbaoConstants'
export type {
  VBAONodeOptions,
  VBAOQualityPreset,
  VBAOTemporalOptions,
  VBAOTemporalPreset,
} from './vbaoConstants'
