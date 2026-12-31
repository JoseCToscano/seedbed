# AGENTS.md: Seedbed for AI assistants

Seedbed is a CLI, MCP server and GitHub Action. It turns one `seedbed.yaml` into a Stellar **testnet** environment:
funded wallets, your own USDC/EURC look-alikes with SACs, SDEX order books, AMM and Soroswap pools, and an active Blend
lending pool with a real borrow on a private Blend stack. `apply` is idempotent, and every address derives from one seed.

## Setup

Node 20+ and pnpm (`packageManager` pins pnpm 12.16.1). No API keys and no secrets are needed.

```bash
git clone https://github.com/JoseCToscano/seedbed && cd seedbed && pnpm install
```

## Commands and expected output

| Command | Network | Expected output |
|---|---|---|
| `pnpm test` | none (offline) | `Tests  96 passed (96)` in about 2 s |
| `pnpm typecheck` | none | exit 0, no output |
| `pnpm verify` | reads testnet | tests, typecheck, a read-only `plan` of `examples/stablecoin-fx.yaml`, then `PASS` |
| `pnpm seedbed plan -f examples/lending-demo.yaml` | reads testnet | `+` lines for everything a fresh seed would create; writes nothing |
| `pnpm tsx scripts/predict-addresses.ts examples/lending-demo.yaml` | none | JSON with every wallet, SAC and Blend contract address for your seed |
| `pnpm verify --apply` | **writes testnet** | `Applied 27 change(s) in 6 transaction(s).`, then `No changes. Testnet matches examples/stablecoin-fx.yaml.`, then `PASS` (about 65–90 s) |
| `pnpm seedbed apply -f examples/lending-demo.yaml` | **writes testnet** | on a fresh seed, `Applied 32 change(s) in 26 transaction(s).` with the line `+ Blend main: borrower collateral 1.0000000 BTC, borrow 10000.0000000 USDC` (about 161 s) |
| run the same `apply` again | reads testnet | `No changes. Testnet matches examples/<name>.yaml.` |
| `pnpm seedbed doctor -f examples/stablecoin-fx.yaml` | reads testnet | after an apply: `✓` lines, then `Healthy.` |

The first run creates a throwaway seed at `.seedbed/seed`. `.seedbed/` git-ignores itself. Don't print or commit
anything in `.seedbed/`, since it holds the seed and secret keys. Seedbed itself never prints secrets.

## Which commands write to testnet

- **Write:** `apply`, `verify --apply`, `reset-recover`, `destroy --yes`. Also the MCP tools `seedbed_apply`,
  `seedbed_market`, `seedbed_wallets` and `seedbed_lending_pool`, plus `scripts/mcp-client.ts` and
  `docs/evidence/e2e-live.sh`. These use friendbot and testnet fees only. There is no mainnet write path.
- **Read only:** `plan`, `doctor`, `addresses`, `verify` (without `--apply`), and `import` (reads public mainnet
  Horizon and writes a local YAML file).
- **Offline:** `pnpm test`, `pnpm typecheck`, `scripts/predict-addresses.ts`. `env` writes keypairs to a local file
  (mode 600) and prints only its path.

## Where the evidence lives

[`docs/evidence/README.md`](docs/evidence/README.md) indexes every committed log. Each one is a real run on public
testnet unless it says otherwise, with stellar.expert links for each transaction.

## Verifying the headline numbers

| Claim (README) | How to check |
|---|---|
| 96 offline tests | `pnpm test` |
| Active Blend pool: 20,000 USDC supplied, 10,000 USDC borrowed against 1 BTC, 32 changes in 26 txs | `grep -n "Blend main\|Applied\|status" docs/evidence/blend-deterministic-addresses.txt`. Open the borrow tx `61972ab0…` on stellar.expert. Or run the lending `apply` above |
| All six Blend contracts land at addresses predicted offline | `grep -n "^match\|identical" docs/evidence/blend-deterministic-addresses.txt`. Or run `predict-addresses`, then `apply`, then compare with `examples/lending-demo.lock.json` |
| A second apply changes nothing | run any `apply` twice. Also the logs `e2e-live-*.txt` |
| `reset-recover` rebuilds wallets at the same addresses | `docs/evidence/e2e-live-*.txt`: compare the `fund` lines before `destroy` and after `reset-recover` |
| `pnpm verify --apply` takes about 65–90 s | `tail -3 docs/evidence/verify-apply-fresh-clone.txt` prints `real 67.53 s`; `tail -3 docs/evidence/verify-apply-fresh-clone-2.txt` prints `real 64.38` (a second fresh clone). Slower machines take longer, mostly vitest startup |
| MCP: the same request twice, the second applies 0 changes | `docs/evidence/mcp-client-run.txt` |
| The Action runs in the CI of the example app in this repo (`examples/consumer-app`, `uses: ./`) | `docs/evidence/gh-actions-consumer-example.txt` |

## What's mocked

- The assets (USDC, EURC, BTC, BLND) are look-alikes from your own issuer, not Circle's.
- The Blend oracle is Blend's mock oracle, with prices set in the YAML.
- The Blend stack is private: Blend's own testnet wasm (the "V2" hashes in Blend's `testnet.contracts.json`, unmodified),
  deployed fresh per seed. It is not Blend's shared deployment and has no emissions.
- `pnpm test` runs against an in-memory fake ledger ([`test/fake-ledger.ts`](test/fake-ledger.ts)). Every log in
  `docs/evidence/` is real testnet.
- No public testnet reset has happened since Seedbed was written. The README section "What "same addresses" means"
  lists what is proven live, what is proven on the fake ledger, and what depends on Blend.

## Code map

`src/planner.ts` (pure diff), `src/executor.ts` (batched txs), `src/blend.ts` + `src/blend-plan.ts` (private Blend
stack), `src/doctor.ts`, `src/mcp-server.ts` (10 tools), `src/cli.ts`, `action.yml`. Tests are in `test/`.
