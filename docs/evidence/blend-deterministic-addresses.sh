#!/bin/bash
# Fresh clone, fresh seed: predict the Blend stack addresses offline, deploy everything, compare with the lock.
set -uo pipefail
SRC="$1"; WORK="$2"; F=examples/lending-demo.yaml
rm -rf "$WORK"; git clone -q "$SRC" "$WORK"; cd "$WORK"
echo "# Blend stack from scratch on a fresh seed: addresses predicted offline, then deployed on public testnet"
echo "# date: $(date -u +%Y-%m-%dT%H:%M:%SZ)   commit: $(git rev-parse --short HEAD)"
npx -y pnpm@12.16.1 install --frozen-lockfile >/dev/null 2>&1
echo; echo '$ pnpm tsx scripts/predict-addresses.ts examples/lending-demo.yaml > predicted.json   # no network'
npx -y pnpm@12.16.1 -s tsx scripts/predict-addresses.ts $F > predicted.json; cat predicted.json
echo; echo '$ pnpm tsx scripts/predict-addresses.ts examples/lending-demo.yaml   # again, new process: identical?'
npx -y pnpm@12.16.1 -s tsx scripts/predict-addresses.ts $F | diff -q - predicted.json && echo "identical"
echo; echo "\$ pnpm seedbed apply -f $F"
npx -y pnpm@12.16.1 -s seedbed apply -f $F 2>&1 | grep -v '^\$ tsx'; echo "[exit ${PIPESTATUS[0]}]"
echo; echo '$ compare predicted.json with the lock (accounts, SACs, Blend stack, pool)'
node -e '
const p=require("./predicted.json"), l=require("./examples/lending-demo.lock.json");
const pairs=[["accounts",JSON.stringify(p.accounts),JSON.stringify(l.accounts)],
 ...Object.entries(p.sacs).map(([c,a])=>["SAC "+c,a,l.assets[c].sac]),
 ...["comet","emitter","backstop","pool_factory","oracle"].map(k=>["blend."+k,p.blend[k],l.blend[k]]),
 ...Object.entries(p.blend.pools).map(([n,a])=>["pool "+n,a,l.blend.pools[n].address])];
let ok=true; for (const [k,a,b] of pairs){ const m=a===b; ok&&=m; console.log((m?"match ":"DIFF  ")+k.padEnd(18)+(k==="accounts"?"":a)); }
console.log("pool main status:", l.blend.pools.main.status, "(0 = active)"); process.exit(ok?0:1);'
echo "[exit $?]"
