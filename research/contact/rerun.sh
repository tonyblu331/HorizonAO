#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
export OPENBLAS_NUM_THREADS=1
test "$(git -C nilo rev-parse HEAD)" = c770cf3a6232e47335b3dcebdfe430786a79b10c
node export.mjs
node bundle.mjs
python trace.py
g++ -std=c++17 -O3 -fPIC -shared regional.cpp -o out/region.so
python regional.py
python run.py
python compare.py
python validate.py
python package_viewer.py
python verify_viewer.py
