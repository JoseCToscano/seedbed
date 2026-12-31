#!/bin/bash
# Live testnet lifecycle for one example, from a fresh clone and a fresh seed:
# plan -> apply -> apply (must be "No changes") -> destroy -> reset-recover (same addresses) -> apply (must be "No changes").
# Usage: e2e-live.sh <repo path or URL> <empty work dir> <example name>
set -uo pipefail
SRC="$1"; WORK="$2"; EX="$3"; F="examples/$EX.yaml"; LOCK="examples/$EX.lock.json"
fail() { echo "FAILED: $*"; exit 1; }
run() { echo; echo "\$ $*"; local t0=$SECONDS; "$@" 2>&1 | tee .last; local rc=${PIPESTATUS[0]}; echo "[exit $rc, $((SECONDS - t0)) s]"; return $rc; }
rm -rf "$WORK"
echo "# e2e-live: $EX on public Stellar testnet, fresh clone + fresh seed"
echo "# date: $(date -u +%Y-%m-%dT%H:%M:%SZ)   node: $(node -v)"
git clone -q "$SRC" "$WORK" && cd "$WORK" || fail clone
echo "# commit: $(git rev-parse HEAD)"
run npx -y pnpm@12.16.1 install --frozen-lockfile >/dev/null || fail install
echo "(install ok)"
P="npx -y pnpm@12.16.1 -s seedbed"
run $P plan -f "$F" || fail plan
run $P apply -f "$F" || fail "first apply"
cp "$LOCK" .e2e-lock1.json
run $P apply -f "$F" || fail "second apply"
grep -q "^No changes" .last || fail "second apply was not a no-op"
run $P destroy -f "$F" --yes || fail destroy
run $P plan -f "$F" || fail "plan after destroy"
run $P reset-recover -f "$F" || fail reset-recover
run $P apply -f "$F" || fail "apply after reset-recover"
grep -q "^No changes" .last || fail "apply after reset-recover was not a no-op"
echo; echo "\$ diff <(jq .accounts lock-after-first-apply) <(jq .accounts lock-now)"
diff <(jq -S .accounts .e2e-lock1.json) <(jq -S .accounts "$LOCK") && echo "same addresses: yes" || fail "addresses changed"
echo; echo "# PASS: $EX"
