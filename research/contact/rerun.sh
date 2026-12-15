#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
export OPENBLAS_NUM_THREADS=1
test "$(git -C nilo rev-parse HEAD)" = a23c0b0c580201f82627fbb8e5789a1e5a6fe40d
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
