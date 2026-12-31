#!/bin/bash
# Replays .github/workflows/ci.yml step by step in a fresh clone, on Node 22 (as setup-node does).
# Usage: docs/evidence/ci-local.sh <node-22 install dir> <repo path or URL> <empty work dir>
set -eo pipefail
NODE22="$1"; SRC="$2"; WORK="$3"
export PATH="$NODE22/bin:$PATH" CI=true
step() { echo; echo "\$ $*"; "$@"; }
rm -rf "$WORK"; echo "# ci-local: replay of .github/workflows/ci.yml in a fresh clone"
echo "# date: $(date -u +%Y-%m-%dT%H:%M:%SZ)   host: $(uname -sm)"
step git clone -q "$SRC" "$WORK"; cd "$WORK"
echo "# commit: $(git rev-parse HEAD)"
echo; echo "## job: test"
step node -v
step npx -y pnpm@12.16.1 install --frozen-lockfile
step npx -y pnpm@12.16.1 typecheck
step npx -y pnpm@12.16.1 test
step npx -y pnpm@12.16.1 build
echo; echo "\$ node dist/cli.js --help && node dist/cli.js apply --help"; node dist/cli.js --help && node dist/cli.js apply --help
echo; echo "## job: gitleaks (local binary; CI downloads v8.28.0)"
step gitleaks version
step gitleaks detect --source . --no-banner --redact
echo; echo "## workflow lint"
step actionlint -version
step actionlint .github/workflows/ci.yml .github/workflows/e2e.yml .github/workflows/pages.yml
echo; echo "# all steps exited 0"
