#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
export OPENBLAS_NUM_THREADS=1
# Builds the two reference sets and all control captures from a clean lab.
bash holdout.sh
HOLDOUT=1 python run.py coreOne coreSix coreDeep coreHalf coreThree coreTen coreTwelve coreLong coreStable coreAdaptive coreAdaptiveDeep coreReuse
node export.mjs
python trace.py
python run.py coreLite coreDeep coreTen coreTwelve coreStable coreAdaptive core
python census.py
python budget.py
python holdview.py --budget
