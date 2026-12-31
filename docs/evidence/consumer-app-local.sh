#!/bin/bash
# Replays .github/workflows/consumer-example.yml locally: fresh clone, the Action's steps, then the app's tests.
set -uo pipefail
SRC="$1"; WORK="$2"; F=examples/consumer-app/seedbed.yaml
rm -rf "$WORK"; git clone -q "$SRC" "$WORK"; cd "$WORK"
echo "# consumer-example workflow, replayed locally on public testnet (fresh clone, fresh seed)"
echo "# date: $(date -u +%Y-%m-%dT%H:%M:%SZ)   commit: $(git rev-parse --short HEAD)   node: $(node -v)"
echo; echo '## step: uses ./ (action.yml: install + build, then apply with no seed = fresh addresses)'
echo '$ npx -y pnpm@12.16.1 install --frozen-lockfile && npx -y pnpm@12.16.1 build'
npx -y pnpm@12.16.1 install --frozen-lockfile >/dev/null 2>&1 && npx -y pnpm@12.16.1 build >/dev/null 2>&1 && echo "(ok)"
echo "\$ node dist/cli.js apply -f $F"; node dist/cli.js apply -f $F; echo "[exit $?]"
echo; echo '## step: write the wallets keys for the tests'
echo "\$ node dist/cli.js env -f $F"; node dist/cli.js env -f $F; echo "[exit $?]"
echo; echo "## step: run the app's tests against the environment"
echo '$ npx -y pnpm@12.16.1 exec vitest run --root examples/consumer-app --reporter=verbose'
npx -y pnpm@12.16.1 exec vitest run --root examples/consumer-app --reporter=verbose 2>&1 | sed -e $'s/\x1b\\[[0-9;]*m//g'; echo "[exit ${PIPESTATUS[0]}]"
echo; echo '## then: apply puts back what the tests used (the maker bid that was hit, alice tops back up to 100 USDC)'
echo "\$ node dist/cli.js apply -f $F"; node dist/cli.js apply -f $F; echo "[exit $?]"
