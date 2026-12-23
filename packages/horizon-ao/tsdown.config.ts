import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: 'src/index.ts',
  format: ['esm'],
  dts: { generator: 'tsrs' },
  sourcemap: true,
  clean: true,
  deps: {
    neverBundle: ['three'],
  },
})
