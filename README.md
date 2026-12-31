# Seedbed

**Stellar grows when people build on it. But every new project starts the same way: days of testnet setup.**

Accounts, trustlines, your own USDC, an order book, a lending pool you can borrow from. Deploying a Blend pool by hand,
you find its backstop wants ~245k testnet BLND you can't get. Then a testnet reset wipes it all.

**Seedbed grows all of it from one YAML file and one command.**

**▶ [Watch the 90-second video](https://youtu.be/t2PHb6PZN6I)**

![Terminal recording: seedbed apply on examples/agent-payments.yaml funds four wallets, sets trustlines, mints USDC, places three asks and three bids, deploys the USDC contract and extends its rent: 17 changes in 3 transactions. Running the same command again prints "No changes. Testnet matches examples/agent-payments.yaml."](docs/media/demo.gif)
<sub>Real output on public testnet ([transcript](docs/media/demo-transcript.json)). The first apply took 44 s; the recording plays it at 12x.</sub>

## What Seedbed does

- **A real DeFi testnet, not just tokens:** an active Blend lending pool with a real borrow, your own USDC and EURC,
  SDEX order books, AMM and Soroswap pools.
- **Run it again and nothing changes.** It plans first, then applies only what's missing, like infrastructure-as-code.
- **Same addresses from one seed:** rebuild after a wipe and everything lands where it was
  ([what is proven](#what-same-addresses-means)).
- **It heals itself:** `seedbed doctor` finds what drifted (a taker ate part of your order book, a wallet ran short)
  and the next apply re-grows only that ([log](docs/evidence/cli-book-refill.txt)).

## Try it

```bash
npx @josectoscano/seedbed init     # writes a starter seedbed.yaml (USDC, EURC, a book, an AMM and a Soroswap pool)
npx @josectoscano/seedbed apply    # builds it on testnet; run it again: "No changes."
```

The lending pool, from a clone:

```text
$ seedbed apply -f examples/lending-demo.yaml
    + Blend main: lender supply 20000.0000000 USDC
    + Blend main: borrower collateral 1.0000000 BTC, borrow 10000.0000000 USDC
Applied 32 change(s) in 26 transaction(s).
```
<sub>Fresh seed, public testnet, Dec 31 2026 (UTC): [full log](docs/evidence/blend-deterministic-addresses.txt) ·
[the borrow on stellar.expert](https://stellar.expert/explorer/testnet/tx/61972ab0e6ff4ef7b6da43489fdf107dec2ca1ad59984539946936572b53bd30)</sub>

## How to run

**Full check from a clone, about 65–90 s** (Node 20+ and pnpm):

```bash
git clone https://github.com/JoseCToscano/seedbed && cd seedbed && pnpm install
pnpm verify --apply    # 96 tests, typecheck, plan, live apply, then "No changes"
```

- **Offline only:** `pnpm test`, `pnpm typecheck`.
- **Your seed** lives in `.seedbed/seed`, which git-ignores itself. Seedbed never prints secrets.
- **Timings, doctor and the Blend run:** [docs/reference.md](docs/reference.md#how-to-run-a-live-testnet-market-from-a-fresh-clone-in-under-two-minutes)
  ([log](docs/evidence/verify-apply-fresh-clone.txt)).

## Who it's for

- **Stellar dApp and agent builders** whose demo or tests need DeFi state on testnet.
- **Hackathon teams** who rebuild after every reset.
- **CI pipelines:** a GitHub Action grows the environment before your tests and outputs every address.
- **AI assistants:** an MCP server ("EURC/USDC at 1.08 with 10k depth"). Secret keys go to a file, never into the model.

## How it works

- **Plan:** read testnet, diff it against your file.
- **Apply:** send the diff in batched transactions, re-plan until nothing is left.
- **One seed:** every key and contract salt comes from `sha256(seed | scenario | account)`.
- **Lock file:** every address, offer id and tx link.

```mermaid
flowchart LR
  Y["seedbed.yaml"] --> P["plan: read testnet, diff"] --> A["apply: batched txs, re-plan until empty"]
  A --> E["testnet: wallets, assets + SACs, SDEX book, AMM, Soroswap, private Blend pool"]
  A --> L["lock file: addresses, tx links"]
  E --> D["doctor: what broke, what breaks next"]
  M["MCP server · GitHub Action"] --> P
```

More: [docs/reference.md](docs/reference.md#how-it-works).

## Proof

All in [`docs/evidence/`](docs/evidence/README.md).

- **All 3 examples live from a fresh clone and seed:** apply → "No changes" → destroy → rebuild at the same
  addresses → "No changes" ([FX](docs/evidence/e2e-live-stablecoin-fx.txt), [Blend](docs/evidence/e2e-live-lending-demo.txt),
  [payments](docs/evidence/e2e-live-agent-payments.txt)).
- **Active Blend pool from nothing:** 20,000 USDC supplied, 10,000 USDC borrowed against 1 BTC. All six Blend
  contracts landed at the addresses predicted offline ([log](docs/evidence/blend-deterministic-addresses.txt)).
- **Mainnet market copied to testnet:** Circle's EURC/USDC book at mainnet ledger 66278943; all 20 offers matched
  price and size ([log](docs/evidence/cli-import-mainnet-eurc-usdc.txt)).
- **96 offline tests** on a [fake ledger](test/fake-ledger.ts) that replays Seedbed's real signed transactions, with
  injected faults: timeouts that land, lagging nodes, friendbot limits, surge pricing, resets.
- **CI:** the example app's tests run green on a GitHub runner against an environment the Action grows
  ([log](docs/evidence/gh-actions-consumer-example.txt)).
- **MCP:** a scripted client sends the same request twice; the second applies 0 changes ([log](docs/evidence/mcp-client-run.txt)).
- **On npm:** [`@josectoscano/seedbed`](https://www.npmjs.com/package/@josectoscano/seedbed) 0.2.0.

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

## New for Stellar in 2026

- **Checked:** which DeFi primitives can be seeded on testnet with no admin rights ([spike S01](docs/spikes/S01-permissionless-defi.md)).
- **Yes:** classic assets, SACs, SDEX, AMM and Soroswap.
- **No:** a Blend pool on the shared deployment can't be activated without Blend's own backstop.
- **So Seedbed builds a private Blend stack** from Blend's own unmodified testnet wasm, activates it and borrows from it
  ([spike S02](docs/spikes/S02-own-blend-stack.md)). We did not find another tool that does this.

## What's next (not built yet)

- **Blend v2.1** the day its testnet hashes are published (one constant to swap).
- **Shareable seeds:** a team commits one `seedbed.yaml` and everyone gets the same testnet economy at the same addresses.
- **More protocols** in the same file: lending markets, oracles, perps, as they ship on testnet.
- **Snapshot and replay:** copy a richer slice of mainnet state (books, pools, balances) for realistic tests.
- **Reset-day automation:** a scheduled Action that re-grows every team's environment the moment testnet resets.

## What's mocked / limits

- **Testnet only.**
- **Look-alike assets:** USDC, EURC, BTC and BLND come from your own issuer, not Circle's, so you can mint what you need.
- **Private Blend stack with a mock oracle:** your pools don't show in Blend's UI. Lending, borrowing and interest work.
- **Blend "V2" hashes:** v2.1 isn't published for testnet yet.
- **The offline tests use a fake ledger;** everything under "Contract IDs" is real testnet.
- **Details:** [docs/reference.md](docs/reference.md#limits-in-detail).

### What "same addresses" means

Seedbed has not been through a public testnet reset yet. Proven:

- **Wallets, live:** destroy, then `reset-recover` at the same addresses, then "No changes"
  ([log](docs/evidence/cli-destroy-and-reset-recover.txt)).
- **Wallets and SACs after a full reset,** on the fake ledger (`test/offline-apply.test.ts`).
- **The Blend stack** at offline-predicted addresses; each deploy fails if the address differs. After a real reset
  that holds only if Blend re-uploads the same wasm.
- **Soroswap** assigns pair addresses itself.

## Prior work

- **None.** Started for Stellar Hacks: Full Orbit. The first commit and spike S01 are dated Dec 30, 2026
  (`git log --reverse`), and every commit has the same author.
- **Used unmodified:** Blend's published testnet wasm, the Soroswap testnet router, `@stellar/stellar-sdk` and the MCP
  TypeScript SDK.
- **MIT licensed.**

## Go deeper

- [docs/reference.md](docs/reference.md): file format, commands, MCP tools, the GitHub Action, timings, limits
- [docs/evidence/](docs/evidence/README.md): every run log and lock file
- [docs/spikes/](docs/spikes/): S01 what needs no admin rights · S02 own Blend stack · S03 mainnet import
- [examples/](examples/): the three scenarios and the [consumer app](examples/consumer-app/README.md)
- [Site](https://josectoscano.github.io/seedbed/) · [npm](https://www.npmjs.com/package/@josectoscano/seedbed) ·
  [video](https://youtu.be/t2PHb6PZN6I)
