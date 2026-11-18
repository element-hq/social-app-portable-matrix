#!/bin/bash
# Bundle core.ts and the matrix rust SDK's wasm bindings into
# public/matrix-sdk/ (served as /matrix-sdk/core.js). The bindings are
# aurora's: build them first with ../aurora-portable/build-wasm-bindings-photon.sh.
set -euo pipefail
cd "$(dirname "$0")"
AURORA=${AURORA:-../../aurora-portable}
[ -f "$AURORA/src/generated/wasm-bindgen/index_bg.wasm" ] || {
    echo "no wasm bindings in $AURORA: run its build-wasm-bindings-photon.sh"; exit 1; }
rm -rf ../public/matrix-sdk
"$AURORA/node_modules/.bin/esbuild" core.ts --bundle --format=esm --target=es2022 \
    --loader:.wasm=file --asset-names='[name]' --public-path=/matrix-sdk \
    --outfile=../public/matrix-sdk/core.js
ls -lh ../public/matrix-sdk
