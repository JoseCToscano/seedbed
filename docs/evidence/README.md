# Evidence

Every log here is a real run on public Stellar testnet unless it says otherwise. Transaction hashes link to
stellar.expert. Addresses come from throwaway seeds.

| File | What it shows |
|---|---|
| [verify-apply-fresh-clone.txt](verify-apply-fresh-clone.txt) | The README's "How to run" run: `pnpm verify --apply` in a fresh clone at 12042e0 with a fresh seed, output streamed live: 96 tests, typecheck, plan (25 changes), apply (27 changes in 6 tx), then "No changes" |
| [verify-apply-fresh-clone-2.txt](verify-apply-fresh-clone-2.txt) | A second timed run of the same command in a fresh clone at 451e450 with a fresh seed: same 96 tests, 27 changes in 6 tx, then "No changes"; `real 64.38` s |
| [e2e-live-agent-payments.txt](e2e-live-agent-payments.txt) | Fresh clone, fresh seed: plan, apply, a second apply prints "No changes", destroy, reset-recover at the same addresses, "No changes" again |
| [e2e-live-stablecoin-fx.txt](e2e-live-stablecoin-fx.txt) | The same lifecycle for the quickstart example (book, AMM, Soroswap pair) |
| [e2e-live-lending-demo.txt](e2e-live-lending-demo.txt) | The same lifecycle for the private Blend v2 stack with supply and borrow positions |
| [blend-deterministic-addresses.txt](blend-deterministic-addresses.txt) | Fresh seed: every Blend contract address and the pool predicted offline from the seed, then the stack deployed from scratch; all match |
| [cli-import-mainnet-eurc-usdc.txt](cli-import-mainnet-eurc-usdc.txt) | `seedbed import` reads Circle's EURC/USDC book and pool on mainnet (read-only), apply copies it to testnet, and a side-by-side table shows every level at the mainnet price and size |
| [gh-actions-consumer-example.txt](gh-actions-consumer-example.txt) | The consumer-example workflow on a GitHub-hosted runner: the Action grows the environment, then both app tests pass |
| [consumer-app-local.txt](consumer-app-local.txt) | The consumer-example workflow replayed locally: the Action's steps grow `examples/consumer-app/seedbed.yaml`, then the app's own tests (swap, pay) pass on testnet; the next apply restores what they used |
| [gh-actions-e2e-run.txt](gh-actions-e2e-run.txt) | The e2e workflow on GitHub-hosted runners: this repo's own Action applies each example with a fresh seed, then a second apply prints "No changes" (and the earlier failed run that led to a fix) |
| [cli-doctor.txt](cli-doctor.txt) | `seedbed doctor` on live environments: a taker empties a book level, doctor names it, apply fixes it, doctor reports healthy; Blend oracle age and pool status |
| [ci-local-2026-12-30.txt](ci-local-2026-12-30.txt) | Every step of `.github/workflows/ci.yml` replayed in a fresh clone on Node 22 (offline; script: [ci-local.sh](ci-local.sh)) |
| [cli-agent-payments-demo.txt](cli-agent-payments-demo.txt) | The run in the README GIF and "A real run": 17 changes in 3 transactions (including the rent extension), then "No changes" |
| [cli-agent-payments.txt](cli-agent-payments.txt) | An earlier run of the same example (before rent keep-alive existed): 16 changes in 2 transactions, then "No changes" |
| [cli-lending-demo-blend.txt](cli-lending-demo-blend.txt), [cli-lending-demo.txt](cli-lending-demo.txt) | The Blend stack step by step: pool deploy, reserves, backstop deposit, `set_status(0)`, supply, borrow |
| [cli-blend-second-pool.txt](cli-blend-second-pool.txt) | A second pool added later gets its own backstop liquidity ([scenario](lending-demo-2pools.yaml)) |
| [cli-book-refill.txt](cli-book-refill.txt) | A trader sells into the book; the next apply re-places only the filled levels |
| [cli-destroy-and-reset-recover.txt](cli-destroy-and-reset-recover.txt) | Destroy, then reset-recover rebuilds at the same addresses ([scenario](teardown.yaml)) |
| [mcp-client-run.txt](mcp-client-run.txt) | A scripted MCP client over stdio, fresh seed, all 10 tools listed: a market, the same call again (0 changes), wallets, a plan, an active lending pool, doctor (healthy), a mainnet import and its apply |
| [mcp-client-run-2.txt](mcp-client-run-2.txt) | An earlier run of the same client (8 tools at the time) |
| [e2e-fresh-clone-stablecoin-fx.txt](e2e-fresh-clone-stablecoin-fx.txt), [e2e-local-fresh-clone.txt](e2e-local-fresh-clone.txt) | Earlier fresh-clone runs (before the e2e-live lifecycle runs) |
| `*.lock.json` | Lock files written by those runs: every address, offer id, pool id and tx link |
