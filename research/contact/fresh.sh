#!/usr/bin/env bash
# Score the candidates on seeded scenes they were not chosen on. JOBS sets the parallelism.
set -eu
cd "$(dirname "$0")"
export OPENBLAS_NUM_THREADS=1
SEEDS=${SEEDS:-101 102 103 104 105 106 107 108}
METHODS=${METHODS:-shipped shippedLinear packed packedLinear core coreTwelve coreStable coreRes coreResPlane coreTwelveRes coreTwelveResPlane coreStableRes coreStableResPlane coreLite cortao n8ao ssao}
JOBS=${JOBS:-4}
node bundle.mjs
# Unpack Chromium once, before parallel runs race for it.
node --input-type=module -e "import c from '@sparticuz/chromium';await c.executablePath()"
one() {
  mkdir -p "out/fresh/$1"
  (
    cd "out/fresh/$1"
    node ../../../export.mjs --fresh "$1"
    SCENE=$1 python ../../../holdtrace.py
  )
  # shellcheck disable=SC2086
  SCENE=$1 python run.py $METHODS
}
export -f one
export METHODS
printf '%s\n' $SEEDS | xargs -P "$JOBS" -I{} bash -euc 'one {} > out/fresh-{}.log 2>&1 || { tail -n 20 out/fresh-{}.log; exit 1; }'
python freshscore.py "$SEEDS" "$METHODS"
