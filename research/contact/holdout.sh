#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
export OPENBLAS_NUM_THREADS=1
mkdir -p out/hold
(
  cd out/hold
  node ../../export.mjs --holdout
  python ../../holdtrace.py
  g++ -std=c++17 -O3 -fPIC -shared ../../regional.cpp -o out/region.so
  python ../../regional.py
)
node bundle.mjs
HOLDOUT=1 python run.py packed packedLinear shipped shippedLinear core coreLite coreTwelve coreStable coreRes coreResPlane coreResSnap coreResSnapPlane coreTwelveRes coreTwelveResPlane coreTwelveResSnap coreTwelveResSnapPlane coreStableRes coreStableResPlane coreStableResSnap coreStableResSnapPlane vbao cortao n8ao ssao baseThickPlane baseSnapThickPlane areaFastSnapThick
python holdview.py
