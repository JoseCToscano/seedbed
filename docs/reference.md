# Seedbed reference

The long version of the [README](../README.md): how it works, how to run it, the file format, commands, MCP, CI and
limits. Every number links to a log in [`evidence/`](evidence/README.md).

## Why it exists

Builders asked for it in the Stellar Hacks Telegram group, December 2026 (paraphrased): EURC is hard to get on testnet,
a Blend backstop takes ~245k testnet BLND, and one builder asked for a harness that sets up issuers, trustlines, books and pools.

## How it works

`seedbed plan` reads testnet and diffs it against your file, using a pure planner with no I/O. `seedbed apply` sends
the diff in batched transactions and re-plans until nothing is left, so a second apply plans nothing. Every key and
contract salt is derived from one seed (`sha256(seed | scenario | account)`), so the same file gives the same addresses.
The lock file records every address, offer id and tx link. `doctor` reports what broke and what breaks next.

Seedbed deploys contracts, not only accounts and offers: SACs, Soroswap pairs and a whole Blend stack (comet, emitter,
backstop, pool factory, oracle). It activates the pool and borrows from it, with no BLND from anyone.

**Same addresses.** On a fresh seed, all six Blend contracts landed exactly at the addresses predicted offline
([log](evidence/blend-deterministic-addresses.txt)). After `destroy`, `reset-recover` rebuilt every wallet at its old
address, and the next apply printed "No changes" ([3 live runs](evidence/README.md)). A real testnet reset hasn't
happened yet ([what is proven](../README.md#what-same-addresses-means)).

**Tests.** The tests run every example against [`test/fake-ledger.ts`](../test/fake-ledger.ts), a fake ledger that
applies Seedbed's real signed transactions and enforces the core rules Seedbed relies on (sequence numbers, signers,
op limits, liabilities, TTLs). It also injects faults: timeouts that land, lagging RPC nodes, resets. Fee bids follow
`getFeeStats` under surge pricing, capped by `SEEDBED_MAX_FEE`.

**Shipped as a product.** It ships on npm, as a GitHub Action that the example app in this repo uses in CI
([log](evidence/gh-actions-consumer-example.txt)), and as an MCP server with 10 tools.

## How to run: a live testnet market from a fresh clone in under two minutes

Output and times are from a fresh clone at `12042e0` with a fresh seed, Dec 31 2026 15:37 UTC
([full log](evidence/verify-apply-fresh-clone.txt)). Node 20+ and pnpm.

```bash
git clone https://github.com/JoseCToscano/seedbed && cd seedbed && pnpm install   # 7 to 13 s with a cold pnpm store
pnpm verify --apply                                   # about 65–90 s: tests, typecheck, read-only plan, live apply, no-op apply
pnpm seedbed doctor -f examples/stablecoin-fx.yaml    # read-only: checks what the apply just built
pnpm seedbed apply  -f examples/lending-demo.yaml     # 161 s, 26 txs: the Blend stack, pool, supply and borrow
```

```text
$ pnpm verify --apply
      Tests  96 passed (96)
Applied 27 change(s) in 6 transaction(s).
No changes. Testnet matches examples/stablecoin-fx.yaml.
PASS  apply (testnet)              59.3 s
PASS  second apply is a no-op      1.6 s
$ pnpm seedbed doctor -f examples/stablecoin-fx.yaml
✓ books     EURC/USDC: all 10 levels in place
Healthy.
```
<sub>Excerpts, verbatim: verify from the log above, doctor from [cli-doctor.txt](evidence/cli-doctor.txt).</sub>

161 s is from [the lending lifecycle log](evidence/e2e-live-lending-demo.txt). Offline only: `pnpm test`, `pnpm typecheck`;
a [devcontainer](../.devcontainer/devcontainer.json) has Node 22 and pnpm. Your seed lives in `.seedbed/seed`,
which git-ignores itself; Seedbed never prints secrets.

The [GIF in the README](media/demo.gif) is real output on public testnet ([transcript](media/demo-transcript.json)).
The first apply took 44 s; the recording plays it at 12x.

## seedbed.yaml

[`examples/lending-demo.yaml`](../examples/lending-demo.yaml), the file behind the contract IDs in the README:

```yaml
version: 1
name: lending-demo                         # namespaces the derived keys
accounts: [issuer, maker, lender, borrower]   # funded by friendbot; the first one pays fees
assets:
  USDC: { issuer: issuer, sac: true, distribute: { lender: 50000 } }
  BTC: { issuer: issuer, sac: true, distribute: { borrower: 2 } }
books: [{ pair: BTC/USDC, maker: maker, mid: 95000, spread_bps: 10, levels: 4, step_bps: 5, depth: 1, shape: linear }]
amm: [{ pair: XLM/USDC, provider: maker, amounts: [3000, 360] }]
soroswap: [{ pair: BTC/USDC, provider: maker, amounts: [0.5, 47500] }]
blend:
  prices: { USDC: 1, BTC: 95000, XLM: 0.12 }   # mock oracle, USD; refreshed by apply when older than 12 h
  pools:
    - name: main
      reserves: [{ asset: USDC, preset: stable }, { asset: BTC, preset: volatile }, { asset: XLM, preset: volatile }]
      positions:
        - { account: lender, supply: { USDC: 20000 } }
        - { account: borrower, collateral: { BTC: 1 }, borrow: { USDC: 10000 } }
```

When a taker eats part of a book, the next apply puts back only those levels ([log](evidence/cli-book-refill.txt)).
Contracts with under 30 days of rent left are extended to 60. `seedbed import --base EURC --quote USDC` copies a real
mainnet book onto testnet ([log](evidence/cli-import-mainnet-eurc-usdc.txt)). Editor schema:
[`schema/seedbed.schema.json`](../schema/seedbed.schema.json). What needs no admin rights: [spike S01](spikes/S01-permissionless-defi.md).

## Commands, MCP and CI

**Commands:** `plan` (read-only diff), `apply` (idempotent; writes `FILE.lock.json`), `doctor` (expiring contracts,
stale oracle prices, inactive pools, filled levels, wrong seed, each with its fix), `reset-recover`, `destroy --yes`,
`import`, `addresses`, `env` (keypairs to `.seedbed/`, mode 600) and `init`.

**MCP** (`npx -y -p @josectoscano/seedbed seedbed-mcp`, stdio): 10 tools, including `seedbed_market` ("EURC/USDC at
1.08 with 10k depth"), `seedbed_lending_pool`, `seedbed_doctor` and `seedbed_write_env`, which returns only a file path.
Secret keys go to a local file, never into the model's context. A scripted client sends the same request twice; the
second applies 0 changes ([log](evidence/mcp-client-run.txt)).

**CI:** `uses: JoseCToscano/seedbed@v0.2.0` with `scenario:` and an optional `seed:` secret; it outputs every address
as JSON. [`examples/consumer-app/`](../examples/consumer-app/README.md) is a payments app whose tests (swap XLM into USDC,
pay a shop) run against an environment the Action grows, green on a GitHub runner ([log](evidence/gh-actions-consumer-example.txt)).

## Limits in detail

- **Mocked on purpose:** the assets (USDC, EURC, BTC, BLND) are look-alikes from your own issuer, not Circle's, so you
  can mint as much as you need. The Blend oracle is Blend's mock oracle with prices you set; apply refreshes them
  when they are older than 12 h. The offline tests use a fake ledger; everything under "Contract IDs" is real testnet.
- **Blend version.** Seedbed deploys Blend's own testnet wasm, unmodified: the "V2" hashes in Blend's published
  `testnet.contracts.json`. As of Dec 31 2026 Blend has published no v2.1 tag or testnet hashes. The stack is private to
  your seed and its backstop holds only your own testnet look-alikes: a test fixture, not a place for value. The hashes
  are one constant (`BLEND_TESTNET_WASM` in [`src/blend.ts`](../src/blend.ts)) to swap when v2.1 lands on testnet.
- **Not Blend's shared deployment:** your pools won't show in Blend's UI. Emissions and the reward zone aren't
  configured; lending, borrowing and interest work. Adding a reserve to a live pool waits for Blend's one-week timelock.
- Testnet only. Friendbot gives each wallet 10,000 XLM; plan warns when one wallet needs more than ~9,000.
  `destroy` can't delete contracts, so a later apply reuses them.
