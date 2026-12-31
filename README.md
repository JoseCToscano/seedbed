# Seedbed

**Stellar testnet setup takes days. Seedbed grows it from one file.**

From one `seedbed.yaml` you get an **active Blend lending pool on testnet**, with real supply and borrow positions and
no BLND backstop to beg for, plus your own USDC/EURC-style assets, SDEX order books, AMM and Soroswap pools.
`seedbed apply` builds it. A second `apply` changes nothing. Every address comes from one seed, so the same file
rebuilds the same environment at the same addresses ([what is proven](#what-same-addresses-means)).

![Terminal recording: seedbed apply on examples/agent-payments.yaml funds four wallets, sets trustlines, mints USDC, places three asks and three bids, deploys the USDC contract and extends its rent: 17 changes in 3 transactions. Running the same command again prints "No changes. Testnet matches examples/agent-payments.yaml."](docs/media/demo.gif)

<sub>Real output on public testnet ([transcript](docs/media/demo-transcript.json)); the first apply took 44 s and is shown 12x faster.</sub>

> **Why.** Pain points builders raised in the Stellar Hacks Telegram group, December 2026 (paraphrased):
> EURC is hard to get on testnet. Circle's USDC is missing from the Blend v2.1 testnet pools. Backstopping a Blend pool
> takes about 245k testnet BLND. Testnet state and rent spikes break demos. One builder asked for a harness that sets
> up issuers, trustlines, order books and pools. Seedbed is that harness.

**Proof.** Each item links to a log you can open or a command you can run:

| Claim | Evidence |
|---|---|
| All 3 examples work live from a fresh clone and a fresh seed: apply, a second apply prints "No changes", destroy (wallets merged away), reset-recover rebuilds the wallets at the same addresses, then "No changes" again | [agent-payments](docs/evidence/e2e-live-agent-payments.txt) · [stablecoin-fx](docs/evidence/e2e-live-stablecoin-fx.txt) · [lending-demo](docs/evidence/e2e-live-lending-demo.txt) |
| An active Blend v2 pool with a real supply and borrow, with no BLND from anyone | [run log](docs/evidence/cli-lending-demo-blend.txt), [design spike S02](docs/spikes/S02-own-blend-stack.md) |
| The whole Blend stack lands at addresses predicted offline from the seed (fresh seed, deployed from scratch) | [blend-deterministic-addresses.txt](docs/evidence/blend-deterministic-addresses.txt) |
| 96 offline tests in under 2 s. A fake ledger replays the real signed transactions with core's rules (sequence numbers, every signer, op limits, liabilities, TTLs), including timeouts that land, lagging RPC nodes and resets | `pnpm test`, [`test/fake-ledger.ts`](test/fake-ledger.ts) |
| A real app's test suite runs in CI against an environment the Action grows (swap XLM into USDC, pay a shop) | [gh-actions-consumer-example.txt](docs/evidence/gh-actions-consumer-example.txt) |
| The repo's own GitHub Action, on GitHub-hosted runners, applies each example and a second apply prints "No changes" | [gh-actions-e2e-run.txt](docs/evidence/gh-actions-e2e-run.txt) |
| Every CI step replayed in a fresh clone on Node 22 | [ci-local-2026-12-30.txt](docs/evidence/ci-local-2026-12-30.txt) |
| An agent gets the same operations over MCP: a second identical request applies 0 changes | [MCP run](docs/evidence/mcp-client-run.txt) |

All evidence: [`docs/evidence/`](docs/evidence/README.md).

## Judge this in 5 minutes

Three commands from a fresh clone (Node 20+, pnpm). Output excerpts and times are from a run on Dec 31, 2026
(15:37 UTC) in a fresh clone at `12042e0` with a fresh seed ([full log](docs/evidence/verify-apply-fresh-clone.txt)).

```bash
git clone https://github.com/JoseCToscano/seedbed && cd seedbed && pnpm install   # 7 to 13 s with a cold pnpm store
pnpm verify --apply                                   # 68 s: tests, typecheck, read-only plan, live apply, no-op apply
pnpm seedbed doctor -f examples/stablecoin-fx.yaml    # 1.2 s: checks what the apply just built
```

The apply streams each transaction as it lands; retries and fee bumps, if any, are printed to stderr.

```text
$ pnpm verify --apply
      Tests  96 passed (96)
Applied 27 change(s) in 6 transaction(s).
No changes. Testnet matches examples/stablecoin-fx.yaml.
── summary
PASS  tests                        2.2 s
PASS  typecheck                    1.2 s
PASS  typecheck tests              1.0 s
PASS  plan (testnet, read-only)    1.1 s
PASS  apply (testnet)              59.3 s
PASS  second apply is a no-op      1.6 s

PASS

$ pnpm seedbed doctor -f examples/stablecoin-fx.yaml
✓ accounts  3 accounts exist
✓ rent      3 contract(s) alive; the first expires in 60.0 days
✓ books     EURC/USDC: all 10 levels in place

Healthy.
```

Every `tx` line in the apply output links to stellar.expert, so each change can be checked on the public explorer.

## Quickstart

From npm, no clone: `npx @josectoscano/seedbed init` writes a starter `seedbed.yaml`, then `npx @josectoscano/seedbed apply`.

```bash
git clone https://github.com/JoseCToscano/seedbed && cd seedbed
pnpm install                                         # Node 20+
pnpm seedbed plan  -f examples/stablecoin-fx.yaml    # diff against testnet, read-only
pnpm seedbed apply -f examples/stablecoin-fx.yaml    # about a minute (54 s and 60 s in the committed logs, 6 txs): 3 wallets, USDC+EURC with SACs, EURC/USDC book, AMM, Soroswap pair
pnpm seedbed apply -f examples/stablecoin-fx.yaml    # "No changes. Testnet matches examples/stablecoin-fx.yaml."
pnpm seedbed doctor -f examples/stablecoin-fx.yaml   # what is broken or about to break, and the fix
```

Your seed is created at `.seedbed/seed` in the directory you run from (`--seed-dir` or `SEEDBED_SEED` override it).
Seedbed also writes `.seedbed/.gitignore` containing `*`, so the seed and the `.env` files beside it are never staged in
any project. Seedbed refuses to run if a scenario's lock file was written with a different seed. Run `seedbed env` to
write the wallets' secret keys to `.seedbed/<scenario>.env` for your tests. Seedbed never prints secrets.

## A real run

The run in the GIF, from [`docs/evidence/cli-agent-payments-demo.txt`](docs/evidence/cli-agent-payments-demo.txt), on public testnet:

```text
$ seedbed apply -f examples/agent-payments.yaml
+ fund issuer (GCQ55GP77FLPGE26UP5XI6GB4PIRFVKXYIGMSRNRPYKEBDZZQVZZMEQ3) via friendbot
+ fund agent (GBELGZ5JBHEZZXMKE7Z4PWDQ46IHJ4UD6IUIWEBIOYNGGBDLKKR3VQVR) via friendbot
+ fund merchant (GDXRMBVTC4E2BLVWU5LG3KIFV5YQ27A3HKURT35FLHT5JQPZVK6WMTPB) via friendbot
+ fund maker (GDBNCRWXLXTRZ277QG4DD6EQJ6VJUT26KW3BNHU5SCZGSTADFQIZVG7V) via friendbot
tx b82f8f55a6a1b6750638d3f667c24ab1d9618a1572b9da4f023745b8ebb4d6a9 (11 changes)  https://stellar.expert/explorer/testnet/tx/b82f8f55a6a1b6750638d3f667c24ab1d9618a1572b9da4f023745b8ebb4d6a9
    + trustline agent -> USDC
    + trustline merchant -> USDC
    + trustline maker -> USDC
    + mint 500.0000000 USDC to agent
    + mint 358.9203619 USDC to maker
    + ask 1000.0000000 XLM @ 0.1201800 USDC by maker
    + ask 1000.0000000 XLM @ 0.1203600 USDC by maker
    + ask 1000.0000000 XLM @ 0.1205400 USDC by maker
    + bid 1000.0000000 XLM @ 0.1198200 USDC by maker
    + bid 1000.0000000 XLM @ 0.1196400 USDC by maker
    + bid 1000.0000000 XLM @ 0.1194600 USDC by maker
tx b9fa672ed31eebe21bd5705104a5642a5c1761f49d0270834d0446e7801f3e17  https://stellar.expert/explorer/testnet/tx/b9fa672ed31eebe21bd5705104a5642a5c1761f49d0270834d0446e7801f3e17
    + deploy SAC for USDC
tx 5188fa03b0a26cf6e216f59685446ad168ad9f2fca7e8a85c6939cb5c775c31d  https://stellar.expert/explorer/testnet/tx/5188fa03b0a26cf6e216f59685446ad168ad9f2fca7e8a85c6939cb5c775c31d
    ~ extend TTL of 1 contract instance(s) to 60 days (CBXO6G…)

Applied 17 change(s) in 3 transaction(s).

$ seedbed apply -f examples/agent-payments.yaml   # second run
No changes. Testnet matches examples/agent-payments.yaml.
```

More logs: [stablecoin FX via MCP](docs/evidence/mcp-client-run.txt), [lending demo](docs/evidence/cli-lending-demo.txt),
[destroy, then reset-recover at the same addresses](docs/evidence/cli-destroy-and-reset-recover.txt),
[a taker hits the book, apply refills it](docs/evidence/cli-book-refill.txt),
[doctor on a live environment](docs/evidence/cli-doctor.txt).

## What can be seeded without admin rights

We checked this on testnet before writing the tool ([spike S01](docs/spikes/S01-permissionless-defi.md), each row has a
transaction):

| Primitive | Seedbed | Notes |
|---|---|---|
| Classic assets, trustlines, distribution | `assets:` | your own issuer; any 1–12 char code |
| Stellar Asset Contracts (SACs) | `sac: true` | anyone can deploy the SAC for any classic asset |
| SDEX order books | `books:` | mid, spread, levels, step, depth, flat or linear shape |
| Classic AMM pools | `amm:` | `liquidityPoolDeposit` |
| Soroswap pairs | `soroswap:` | via the testnet router's `add_liquidity` |
| Contract rent | `keep_alive_days:` | SAC instances start with ~7 days of TTL. When a managed instance (SAC, Soroswap pair, Blend stack) has less than `keep_alive_days` left (default 30), apply extends it to twice that (60 days), and restores archived ones. Contract storage entries such as Blend positions are extended by the contracts themselves when used |
| Blend v2 lending pools | `blend:` | the shared deployment can't activate a new pool without Blend's own BLND:USDC backstop ([S01](docs/spikes/S01-permissionless-defi.md)). Seedbed deploys a private stack instead: comet backstop token, emitter, backstop, pool factory, mock oracle, then the pool, reserves, backstop deposit, `set_status(0)`, supply and borrow ([S02](docs/spikes/S02-own-blend-stack.md), [run log](docs/evidence/cli-lending-demo-blend.txt)) |

## seedbed.yaml

```yaml
version: 1
name: stablecoin-fx            # namespaces the derived keys
accounts: [issuer, maker, trader]   # each funded by friendbot; the first one pays fees
keep_alive_days: 30            # optional; when a managed contract has less left, apply extends it to 2x (60 days)
assets:
  USDC: { issuer: issuer, sac: true, distribute: { trader: 5000 } }
  EURC: { issuer: issuer, sac: true, distribute: { trader: 5000 } }
books:
  - pair: EURC/USDC            # BASE/QUOTE; XLM is native
    maker: maker
    mid: 1.08                  # quote per base
    spread_bps: 20             # best ask - best bid
    levels: 5                  # per side
    step_bps: 10               # distance between levels
    depth: 10000               # base units per side
    shape: linear              # or flat
amm:
  - { pair: XLM/USDC, provider: maker, amounts: [2000, 240] }
soroswap:
  - { pair: EURC/USDC, provider: maker, amounts: [5000, 5400] }
```

### Blend lending pools

```yaml
blend:
  prices: { USDC: 1, BTC: 95000, XLM: 0.12 }   # mock oracle, USD; apply refreshes them when older than 12 h
  pools:
    - name: main
      reserves:
        - { asset: USDC, preset: stable }        # 95% collateral/liability factors
        - { asset: BTC, preset: volatile }       # 90%
        - { asset: XLM, preset: volatile }
      positions:
        - { account: lender, supply: { USDC: 20000 } }
        - { account: borrower, collateral: { BTC: 1 }, borrow: { USDC: 10000 } }
```

Seedbed issues a `BLND` look-alike, seeds an 80/20 BLND:USDC comet pool (1,000,000 BLND + 25,000 USDC by default,
well above Blend's backstop threshold), and derives every contract address from your seed. That includes the pool,
which the factory deploys with `keccak256(salt || admin)`. After a reset, the stack comes back at the same addresses,
provided Blend has re-uploaded the same wasm to the new testnet. Pools added later get their own backstop liquidity
([run log](docs/evidence/cli-blend-second-pool.txt)). The blend admin (default: the first account) must be the USDC issuer.
The full example is [`examples/lending-demo.yaml`](examples/lending-demo.yaml): pool status 0 (active), the lender
supplied 20,000 USDC, and the borrower posted 1 BTC and borrowed 10,000 USDC.

`distribute` is the free balance a wallet should hold. Seedbed works out and mints what the books and pools need on top,
so a maker never runs out of inventory. When a taker eats part of the book, the next `apply` tops the maker up and puts
the missing levels back ([run log](docs/evidence/cli-book-refill.txt)). Top-ups only ever mint; surplus is never burned.

Editors with the YAML language server get autocompletion and validation from
[`schema/seedbed.schema.json`](schema/seedbed.schema.json) (the examples reference it on their first line).

### Copy a mainnet market

```bash
pnpm seedbed import --base EURC --quote USDC --levels 10 -o my-market.yaml   # read-only, public mainnet Horizon, no keys
pnpm seedbed apply -f my-market.yaml
```

`import` reads a real mainnet SDEX book and the pair's classic AMM pool and writes a scenario with the same price
levels, the same depth profile (scaled to fit testnet when needed) and the pool's reserve ratio, stamped with the
mainnet ledger it read. [`examples/mainnet-eurc-usdc.yaml`](examples/mainnet-eurc-usdc.yaml) is Circle's EURC/USDC
book at mainnet ledger 66278943. Applied on testnet, all 20 offers (15 distinct prices) matched the mainnet price and size
([log with a side-by-side table](docs/evidence/cli-import-mainnet-eurc-usdc.txt), [spike S03](docs/spikes/S03-import-mainnet.md)).

## Commands

| Command | What it does |
|---|---|
| `seedbed plan -f FILE` | read testnet, print the diff (`+` create, `-` remove, `~` change) |
| `seedbed apply -f FILE` | make testnet match; idempotent; writes `FILE.lock.json` with every address, offer id, pool id and tx link |
| `seedbed import --base A --quote B` | read a mainnet book and AMM pool (read-only) and write a scenario with the same shape |
| `seedbed doctor -f FILE` | diagnose: testnet reset, archived or expiring contracts (days left), Blend oracle prices past 24 h, inactive pools, filled book levels, short balances, wrong seed; each finding names its fix ([log](docs/evidence/cli-doctor.txt)) |
| `seedbed reset-recover -f FILE` | detect missing accounts (testnet reset) and rebuild at the same addresses |
| `seedbed destroy -f FILE --yes` | cancel offers, withdraw pools, return assets, drop trustlines, merge wallets into the first account |
| `seedbed addresses -f FILE` | print the lock file (public data only) |
| `seedbed env -f FILE` | write the wallets' keypairs to `.seedbed/<scenario>.env` (mode 600; `.seedbed/` git-ignores itself) |
| `seedbed init` | write a starter `seedbed.yaml` |

## MCP server

The package ships a `seedbed-mcp` bin (`dist/mcp.js`, stdio). From a clone, run `pnpm build` once, then:

```json
{
  "mcpServers": {
    "seedbed": { "command": "node", "args": ["/path/to/seedbed/dist/mcp.js"], "env": { "SEEDBED_HOME": "/path/to/your/app/.seedbed" } }
  }
}
```

From npm, without a clone: `"command": "npx", "args": ["-y", "-p", "@josectoscano/seedbed", "seedbed-mcp"]`.

| Tool | |
|---|---|
| `seedbed_market` | "EURC/USDC at 1.08 with 10k depth": issues the assets, funds issuer/maker/trader, places the book, optional AMM and Soroswap |
| `seedbed_lending_pool` | "an active Blend pool where I can borrow USDC against XLM": private Blend stack, reserves, backstop, lender and borrower positions (~2 min the first time; reports progress per transaction) |
| `seedbed_wallets` | funded payer/payee wallets holding an asset with its SAC, for payment and agent tests |
| `seedbed_plan` / `seedbed_apply` | any scenario, inline YAML or by name |
| `seedbed_import_market` | copy a mainnet market's book and pool shape into a saved scenario (read-only on mainnet) |
| `seedbed_doctor` | what is broken or about to break in a scenario's environment, with the fix for each finding |
| `seedbed_list_scenarios`, `seedbed_addresses` | bundled examples, saved scenarios, lock files |
| `seedbed_write_env` | writes keypairs to a local file and returns only the path, so secrets never enter the model's context |

[`scripts/mcp-client.ts`](scripts/mcp-client.ts) drives the server over stdio like an agent would: one market call, the
same call again (0 changes), then wallets, a plan and an active Blend lending pool. Output:
[first run](docs/evidence/mcp-client-run.txt), [run with the lending pool](docs/evidence/mcp-client-run-2.txt).

## Use it in your CI

Your app's tests need wallets, assets and liquidity on testnet. Grow them in the job, then run the tests:

```yaml
jobs:
  app-tests:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      - uses: JoseCToscano/seedbed@v0.2.0       # grows the env; outputs every address as JSON
        id: seed
        with: { scenario: seedbed.yaml, seed: "${{ secrets.SEEDBED_SEED }}" }   # omit seed for fresh addresses
      - run: node "${{ steps.seed.outputs.cli }}" env -f seedbed.yaml   # keypairs into .seedbed/, never printed
      - run: npm test                           # your tests read seedbed.lock.json and that file
```

[`examples/consumer-app/`](examples/consumer-app/README.md) is that setup end to end: a small payments app (swap XLM into USDC
on the SDEX, pay a shop) written with plain stellar-sdk, and its tests run against the environment in
[`examples/consumer-app/seedbed.yaml`](examples/consumer-app/seedbed.yaml).
[`consumer-example.yml`](.github/workflows/consumer-example.yml) grows it with this repo's own Action and runs the
tests. It passed on a GitHub-hosted runner ([log](docs/evidence/gh-actions-consumer-example.txt)), and a local replay
shows the next apply restoring what the tests used ([log](docs/evidence/consumer-app-local.txt)).

[`.github/workflows/e2e.yml`](.github/workflows/e2e.yml) runs the Action on each shipped example (on demand and
weekly, since it needs testnet): apply, then a second apply that must report no changes. The default CI job
([`ci.yml`](.github/workflows/ci.yml)) needs no secrets and no network: every test runs on the in-memory ledger.

## How it works

```mermaid
flowchart LR
  Y["seedbed.yaml"] --> P["plan<br/>read testnet, diff"]
  P --> A["apply<br/>batched txs, re-plan until nothing is left"]
  A --> L["lock file<br/>addresses, offer ids, tx links"]
  A --> E
  subgraph E["testnet environment"]
    direction TB
    E1["wallets + your assets + SACs"]
    E2["SDEX book · classic AMM · Soroswap pair"]
    E3["private Blend stack: active pool, supply, borrow"]
  end
  E --> D["doctor<br/>what broke, what breaks next"]
  I["import<br/>mainnet book + pool, read-only"] --> Y
  M["MCP server<br/>10 tools for agents"] --> P
  M --> A
  E -. "second apply" .-> P
```


- **Deterministic wallets.** key = sha256(seed | scenario | account). The same seed gives the same addresses on any
  machine and after any reset, so asset ids and SAC addresses stay the same too.
- **A pure planner.** `plan(scenario, chainState) → actions` has no I/O and is unit-tested ([`test/`](test)), including
  "a second apply plans nothing", partial fills, resets and TTL.
- **A fake ledger for everything else.** [`test/fake-ledger.ts`](test/fake-ledger.ts) sits behind the exact Horizon,
  RPC and friendbot calls and applies the signed transactions seedbed builds with core's rules: sequence numbers, a
  signature from every op source, at most 100 ops and 20 signatures, trustlines, selling liabilities, offer ids, pool
  shares, contract creation and TTLs. The examples converge on it in one apply, and so do runs with injected faults:
  a submit that lands but times out (never resubmitted), a lagging node's stale sequence, friendbot rate limits, RPC
  reporting a new contract late, surge pricing with fee stats that lag it, and a testnet reset in a long-lived process.
- **Batching.** Classic operations go into transactions of up to 100 ops, signed by every account involved. SAC deploys,
  Soroswap calls and TTL extensions go through Soroban RPC. Every network call retries on "try again later" errors and
  rate limits, and each retry is printed to stderr (`seedbed: retrying friendbot (1/6): …`).
- **Fees.** Seedbed bids 10,000 stroops per classic op and 1,000,000 per Soroban tx, raised to twice the network's p99
  inclusion fee (RPC `getFeeStats`) under surge pricing. Stellar charges the clearing price, not the bid. A tx rejected
  with `tx_insufficient_fee` is rebuilt once at 10× the bid. No bid goes above `SEEDBED_MAX_FEE` (stroops per op,
  default 10,000,000). Every bump is printed to stderr.
- **Convergence passes.** Anything that depends on a contract created in the same run, such as the TTL of a new SAC or
  Soroswap pair, is applied in follow-up passes (up to 4). When RPC reports a just-created contract late, seedbed
  re-reads it instead of planning without it, so the first `apply` already leaves nothing to do.

## What "same addresses" means

Seedbed has not been through a public testnet reset yet, so here is exactly what is proven:

- **Wallets:** live, from a fresh clone. `destroy` merges every wallet but the first, `reset-recover` recreates them at
  the same addresses, and the next apply prints "No changes" ([e2e-live logs](docs/evidence/README.md)). Contracts
  survive a destroy, so that run reuses the SACs, pairs and Blend stack instead of redeploying them.
- **Contracts after a full reset:** on the fake ledger, a reset wipes accounts *and* contracts, and apply rebuilds the
  wallets and SACs at the same addresses (`test/offline-apply.test.ts`).
- **Blend stack:** every Blend contract address is computed from the seed before anything is deployed, and each
  deploy fails if the address differs. On a fresh seed, the comet, emitter, backstop, pool factory, oracle and pool
  all landed exactly where `scripts/predict-addresses.ts` said, offline, beforehand
  ([log](docs/evidence/blend-deterministic-addresses.txt)). After a real reset this holds if Blend re-uploads the same
  wasm. Soroswap pair addresses are assigned by Soroswap's factory, not by seedbed.

## Limits

- Testnet only. The assets are look-alikes from your own issuer, not Circle's USDC/EURC. That's the point: you can mint as
  much as you need.
- Blend: seedbed's pools live on a private stack with a mock oracle, not on Blend's shared testnet deployment, so they
  won't show up in Blend's own UI. Emissions and the backstop reward zone aren't configured; lending, borrowing and
  interest work. Reserves can only be added immediately while a pool is in Setup; adding one to a live pool waits
  Blend's one-week timelock.
- Friendbot gives each wallet 10,000 XLM. Plan warns when a book or pool needs more than ~9,000 XLM from one wallet.
- Seedbed expects to be the only one placing offers for a maker's pair. Someone else's offers on your own assets
  are left alone.
- `destroy` can't delete contracts. SACs and pairs stay until their TTL runs out, and liquidity in a Soroswap pair or
  a Blend pool stays in that contract. After a destroy, `apply` or `reset-recover` reuses them.

## Development

A [devcontainer](.devcontainer/devcontainer.json) sets up Node 22 and the pinned pnpm, then runs `pnpm install`.

```bash
pnpm verify            # tests + typecheck + read-only plan on the quickstart example, then PASS/FAIL
pnpm verify --apply    # also apply on testnet and check that a second apply prints "No changes"
pnpm test              # offline: planner, fake-ledger apply/destroy/doctor runs, Blend stack, MCP server
pnpm typecheck         # src and tests
pnpm tsx scripts/mcp-client.ts   # live MCP run against testnet
```

MIT licensed.
