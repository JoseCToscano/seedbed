# Seedbed

**Your Stellar demo needs stablecoins, an order book and a lending pool you can borrow from. Testnet gives you none of
them.** You spend hours on friendbot, trustlines and hand-placed offers, then deploy a Blend pool by hand and find its
backstop wants ~245k testnet BLND you can't get. The next testnet reset wipes all of it.

**Seedbed grows all of it from one YAML file:** an active Blend pool with a real borrow, your own USDC and EURC, SDEX
order books, AMM and Soroswap pools. Run it again and nothing changes. Rebuild it and it lands at the same addresses
([what is proven](#what-same-addresses-means)).

```bash
npx @josectoscano/seedbed init     # writes a starter seedbed.yaml (USDC, EURC, a book, an AMM and a Soroswap pool)
npx @josectoscano/seedbed apply    # builds it on testnet; a second apply prints "No changes."
```

```text
$ seedbed apply -f examples/lending-demo.yaml
    + Blend main: lender supply 20000.0000000 USDC
    + Blend main: borrower collateral 1.0000000 BTC, borrow 10000.0000000 USDC
Applied 32 change(s) in 26 transaction(s).
```
<sub>Fresh seed, public testnet, Dec 31 2026 (UTC): [full log](docs/evidence/blend-deterministic-addresses.txt) ·
[the borrow on stellar.expert](https://stellar.expert/explorer/testnet/tx/61972ab0e6ff4ef7b6da43489fdf107dec2ca1ad59984539946936572b53bd30)</sub>

- **Lending, not just tokens.** Seedbed deploys contracts, not only accounts and offers: SACs, Soroswap pairs and a
  whole Blend stack (comet, emitter, backstop, pool factory, oracle). It activates the pool and borrows from it, with
  no BLND from anyone.
- **Same addresses from one seed.** Every address is derived from your seed. On a fresh seed, all six Blend contracts
  landed exactly at the addresses predicted offline ([log](docs/evidence/blend-deterministic-addresses.txt)). After `destroy`, `reset-recover` rebuilt every wallet
  at its old address, and the next apply printed "No changes" ([3 live runs](docs/evidence/README.md)). A real testnet
  reset hasn't happened yet ([what is proven](#what-same-addresses-means)).
- **Tested like a ledger, shipped as a product.** 96 offline tests replay Seedbed's real signed transactions on a
  fake ledger that enforces the core rules Seedbed relies on (sequence numbers, signers, op limits, liabilities, TTLs).
  It ships on npm, as a GitHub Action that the example app in this repo uses in CI
  ([log](docs/evidence/gh-actions-consumer-example.txt)), and as an MCP server with 10 tools.

![Terminal recording: seedbed apply on examples/agent-payments.yaml funds four wallets, sets trustlines, mints USDC, places three asks and three bids, deploys the USDC contract and extends its rent: 17 changes in 3 transactions. Running the same command again prints "No changes. Testnet matches examples/agent-payments.yaml."](docs/media/demo.gif)
<sub>Real output on public testnet ([transcript](docs/media/demo-transcript.json)). The first apply took 44 s; the recording plays it at 12x.</sub>

## Who it's for

- **Stellar dApp and agent builders** whose demo or test suite needs DeFi state on testnet: a stablecoin to pay with,
  a book to trade against, a pool to borrow from.
- **CI pipelines.** The GitHub Action grows the environment before your tests run and outputs every address.
- **AI agents.** The MCP server offers the same operations. Secret keys go to a local file, never into the model's context.
- **Hackathon teams** who rebuild their setup after every testnet reset.

Builders asked for it in the Stellar Hacks Telegram group, December 2026 (paraphrased): EURC is hard to get on testnet,
a Blend backstop takes ~245k testnet BLND, and one builder asked for a harness that sets up issuers, trustlines, books and pools.

## How it works

`seedbed plan` reads testnet and diffs it against your file, using a pure planner with no I/O. `seedbed apply` sends
the diff in batched transactions and re-plans until nothing is left, so a second apply plans nothing. Every key and
contract salt is derived from one seed (`sha256(seed | scenario | account)`), so the same file gives the same addresses.
The lock file records every address, offer id and tx link. `doctor` reports what broke and what breaks next.

```mermaid
flowchart LR
  Y["seedbed.yaml"] --> P["plan: read testnet, diff"] --> A["apply: batched txs, re-plan until empty"]
  A --> E["testnet: wallets, assets + SACs, SDEX book, AMM, Soroswap, private Blend pool"]
  A --> L["lock file: addresses, tx links"]
  E --> D["doctor: what broke, what breaks next"]
  M["MCP server · GitHub Action"] --> P
```

The tests run every example against [`test/fake-ledger.ts`](test/fake-ledger.ts), a fake ledger that applies the real
signed transactions and enforces the core rules Seedbed relies on (sequence numbers, signers, op limits, liabilities,
TTLs). It also injects faults: timeouts that land, lagging RPC nodes, resets. Fee bids follow `getFeeStats` under surge pricing, capped by `SEEDBED_MAX_FEE`.

## How to run: a live testnet market from a fresh clone in under two minutes

Output and times are from a fresh clone at `12042e0` with a fresh seed, Dec 31 2026 15:37 UTC
([full log](docs/evidence/verify-apply-fresh-clone.txt)). Node 20+ and pnpm.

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
<sub>Excerpts, verbatim: verify from the log above, doctor from [cli-doctor.txt](docs/evidence/cli-doctor.txt).</sub>

161 s is from [the lending lifecycle log](docs/evidence/e2e-live-lending-demo.txt). Offline only: `pnpm test`, `pnpm typecheck`;
a [devcontainer](.devcontainer/devcontainer.json) has Node 22 and pnpm. Your seed lives in `.seedbed/seed`,
which git-ignores itself; Seedbed never prints secrets. AI assistants: [AGENTS.md](AGENTS.md) has commands and expected output.

## Contract IDs & transactions

From one apply of [`examples/lending-demo.yaml`](examples/lending-demo.yaml) on a fresh seed, public testnet, Dec 31 2026.
The [log](docs/evidence/blend-deterministic-addresses.txt) shows each address predicted offline before the deploy.

| Contract | ID |
|---|---|
| Blend pool `main` (status 0, active) | [`CAHOXQ5ZXOIW2WKWHJPI2RGPJBUQC47ER7NQX7DMGBVX7YKXPYK7RZYL`](https://stellar.expert/explorer/testnet/contract/CAHOXQ5ZXOIW2WKWHJPI2RGPJBUQC47ER7NQX7DMGBVX7YKXPYK7RZYL) |
| Backstop | [`CCYH5TNH7J3AI5U44S5UTNOBM4L76CNNBXEB45DPIBVXRLS6252AIYLX`](https://stellar.expert/explorer/testnet/contract/CCYH5TNH7J3AI5U44S5UTNOBM4L76CNNBXEB45DPIBVXRLS6252AIYLX) |
| Pool factory | [`CDEV66DTFLAPIWPT43MKL6LWZXYKBOI4FPROP73O7WTDWMIVFB2MNT5U`](https://stellar.expert/explorer/testnet/contract/CDEV66DTFLAPIWPT43MKL6LWZXYKBOI4FPROP73O7WTDWMIVFB2MNT5U) |
| Comet BLND:USDC 80/20 | [`CC72JL5YFVQULLF6QJDNMB7TUHOYB5DK6TEBR77RGWA2YHNNNSVDEQG2`](https://stellar.expert/explorer/testnet/contract/CC72JL5YFVQULLF6QJDNMB7TUHOYB5DK6TEBR77RGWA2YHNNNSVDEQG2) |
| Mock oracle | [`CCXHMNBB327UBF3N2TSVJIROQWXGLBYEPVWXRON4D6E3AM73LB5BX7FV`](https://stellar.expert/explorer/testnet/contract/CCXHMNBB327UBF3N2TSVJIROQWXGLBYEPVWXRON4D6E3AM73LB5BX7FV) |

| Step | Transaction |
|---|---|
| Deploy pool `main` | [`c5b32a83…`](https://stellar.expert/explorer/testnet/tx/c5b32a83bc6135379551517582b1808887df781a66e6b5a21419e1452d8ef01b) |
| Backstop deposit | [`7f63cd5e…`](https://stellar.expert/explorer/testnet/tx/7f63cd5e9a659b2ef76ae8f7e5c36b1eef360eec08e74eaa3ff1b61272174a95) |
| `set_status(0)`: pool active | [`1d79577f…`](https://stellar.expert/explorer/testnet/tx/1d79577fbc1b3fbeeb0f12edfbb042edf3660e32a6ee600aea963bc1aa087e65) |
| Lender supplies 20,000 USDC | [`72c2d518…`](https://stellar.expert/explorer/testnet/tx/72c2d5182a2dcc8ef999e15843b1cc9a277355ab851fa6bdda0ce301dd9f6b1b) |
| Borrower posts 1 BTC, borrows 10,000 USDC | [`61972ab0…`](https://stellar.expert/explorer/testnet/tx/61972ab0e6ff4ef7b6da43489fdf107dec2ca1ad59984539946936572b53bd30) |
| Order book: 3 asks + 3 bids (the GIF run) | [`b82f8f55…`](https://stellar.expert/explorer/testnet/tx/b82f8f55a6a1b6750638d3f667c24ab1d9618a1572b9da4f023745b8ebb4d6a9) |

## seedbed.yaml

[`examples/lending-demo.yaml`](examples/lending-demo.yaml), the file behind the contract IDs above:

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

When a taker eats part of a book, the next apply puts back only those levels ([log](docs/evidence/cli-book-refill.txt)).
Contracts with under 30 days of rent left are extended to 60. `seedbed import --base EURC --quote USDC` copies a real
mainnet book onto testnet ([log](docs/evidence/cli-import-mainnet-eurc-usdc.txt)). Editor schema:
[`schema/seedbed.schema.json`](schema/seedbed.schema.json). What needs no admin rights: [spike S01](docs/spikes/S01-permissionless-defi.md).

## Commands, MCP and CI

**Commands:** `plan` (read-only diff), `apply` (idempotent; writes `FILE.lock.json`), `doctor` (expiring contracts,
stale oracle prices, inactive pools, filled levels, wrong seed, each with its fix), `reset-recover`, `destroy --yes`,
`import`, `addresses`, `env` (keypairs to `.seedbed/`, mode 600) and `init`.

**MCP** (`npx -y -p @josectoscano/seedbed seedbed-mcp`, stdio): 10 tools, including `seedbed_market` ("EURC/USDC at
1.08 with 10k depth"), `seedbed_lending_pool`, `seedbed_doctor` and `seedbed_write_env`, which returns only a file path.
A scripted client sends the same request twice; the second applies 0 changes ([log](docs/evidence/mcp-client-run.txt)).

**CI:** `uses: JoseCToscano/seedbed@v0.2.0` with `scenario:` and an optional `seed:` secret; it outputs every address
as JSON. [`examples/consumer-app/`](examples/consumer-app/README.md) is a payments app whose tests (swap XLM into USDC,
pay a shop) run against an environment the Action grows, green on a GitHub runner ([log](docs/evidence/gh-actions-consumer-example.txt)).

## What's mocked / limits

- **Mocked on purpose:** the assets (USDC, EURC, BTC, BLND) are look-alikes from your own issuer, not Circle's, so you
  can mint as much as you need. The Blend oracle is Blend's mock oracle with prices you set; apply refreshes them
  when they are older than 12 h. The offline tests use a fake ledger; everything under "Contract IDs" is real testnet.
- **Blend version.** Seedbed deploys Blend's own testnet wasm, unmodified: the "V2" hashes in Blend's published
  `testnet.contracts.json`. As of Dec 31 2026 Blend has published no v2.1 tag or testnet hashes. The stack is private to
  your seed and its backstop holds only your own testnet look-alikes: a test fixture, not a place for value. The hashes
  are one constant (`BLEND_TESTNET_WASM` in [`src/blend.ts`](src/blend.ts)) to swap when v2.1 lands on testnet.
- **Not Blend's shared deployment:** your pools won't show in Blend's UI. Emissions and the reward zone aren't
  configured; lending, borrowing and interest work. Adding a reserve to a live pool waits for Blend's one-week timelock.
- Testnet only. Friendbot gives each wallet 10,000 XLM; plan warns when one wallet needs more than ~9,000.
  `destroy` can't delete contracts, so a later apply reuses them.

### What "same addresses" means

Seedbed has not been through a public testnet reset yet. Proven: **wallets** live (destroy, then `reset-recover` at
the same addresses, then "No changes"); **wallets and SACs after a full reset** on the fake ledger
(`test/offline-apply.test.ts`); **the Blend stack** at offline-predicted addresses, where each deploy fails if the
address differs. After a real reset that holds only if Blend re-uploads the same wasm. Soroswap assigns pair addresses.

## Prior work

None. Seedbed was started for Stellar Hacks: Full Orbit. The first commit and spike S01 are dated Dec 30, 2026
(`git log --reverse`), and every commit has the same author. It uses these unmodified: Blend's published testnet wasm,
the Soroswap testnet router, `@stellar/stellar-sdk` and the MCP TypeScript SDK.

MIT licensed.
