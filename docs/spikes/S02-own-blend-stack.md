# S02: A private Blend v2 stack you can borrow from, with no admin rights on anything shared

**Date:** 2026-12-30. **Network:** public testnet (`Test SDF Network ; September 2015`).
**Method:** fresh keypairs funded by friendbot, [`scripts/s02-blend-stack.ts`](scripts/s02-blend-stack.ts) using an early version of the
reusable module [`src/blend.ts`](../../src/blend.ts) and `@stellar/stellar-sdk` 17.5.0. All 21 transactions are real
testnet transactions. One run took about 2 minutes.

## Question

S01 showed that a Blend v2 pool on the shared testnet deployment can be deployed but never activated:
`set_status(0)` fails with `#1204` because the backstop needs BLND:USDC comet LP made from Blend's own tokens. Can a
developer get a **fully active pool they can borrow from** by deploying a *private* Blend v2 stack from the wasm hashes
Blend already uploaded to testnet, using their own BLND-like and USDC-like tokens?

## Answer

**Yes.** The pool reached status 0 (admin active), a lender supplied 10,000 USDC-like, and a borrower posted 5,000 XLM
as collateral and **borrowed 100 USDC-like**, which arrived in their wallet.

Final reads:

- Pool `get_config().status` = `0` (admin active).
- Backstop `pool_data(pool)` = `{ blnd: 1,000,000, usdc: 25,000, shares: 100, tokens: 100, q4w_pct: 0 }` (whole units),
  so threshold = blnd⁴·usdc = 2.5e28 ≥ 1e25 (Blend's `100k^5`).
- Borrower `get_positions` = `collateral {1: 5000 XLM}`, `liabilities {0: 100 USDC}`. Borrower USDC-like balance = 100.

## What was deployed (exact order)

| # | Step | Tx |
|---|---|---|
| 1 | Trustlines (admin: BLND+USDC, lender: USDC, borrower: USDC) + mint 10M BLND, 1M USDC to admin, 100k USDC to lender (one classic tx, 4 signers) | [`017aebc0…`](https://stellar.expert/explorer/testnet/tx/017aebc0b8b6570b39ac07a56d5e5ada6baac2dbf10df5c75384ddaf7cebb96d) |
| 2 | SAC for BLND-like | [`e7d0569d…`](https://stellar.expert/explorer/testnet/tx/e7d0569d92750df61002899f17b4a30cbab5de1e5c0f1e91dd664da43e6a8d6f) |
| 3 | SAC for USDC-like | [`1bab8abf…`](https://stellar.expert/explorer/testnet/tx/1bab8abfe2b1633cea0b1a09eba5b8f18292e3571385f8866c172b3a89a52b08) |
| 4 | Comet deploy (wasm `8abc2891…`, no constructor) | [`7bb0f39f…`](https://stellar.expert/explorer/testnet/tx/7bb0f39fbeb552010804f405186e823290023a59d2d62daf9da884bed4f0b44d) |
| 5 | Comet `init(controller=admin, [BLND,USDC], [0.8,0.2], [1M, 25k], fee 0.3%)`; mints 100 LP to admin | [`fe33d91d…`](https://stellar.expert/explorer/testnet/tx/fe33d91d4046ebcceb3ff9f8e2c72bb989e315b83b506e07fa30e7d7f4479ecb) |
| 6 | Emitter deploy (wasm `438a5528…`) | [`085bbad5…`](https://stellar.expert/explorer/testnet/tx/085bbad54810445baab686d475c078d4aa59ddaaa531411d0263e7e15d191f13) |
| 7 | Emitter `initialize(blnd, backstop=precomputed id, comet)` | [`5f3fca63…`](https://stellar.expert/explorer/testnet/tx/5f3fca638f282c194e3a373b4949225ba21bc3c4c45955d44ab34a7f87462fc3) |
| 8 | Pool factory deploy, constructor `PoolInitMeta{backstop=precomputed, blnd_id, pool_hash=a41fc53d…}` | [`bd6d07af…`](https://stellar.expert/explorer/testnet/tx/bd6d07aff5c0e5b6bbb238acfe117bbb1fe52b95c07c184b5eb159d04b5990f2) |
| 9 | Backstop deploy, constructor `(comet, emitter, blnd, usdc, pool_factory=precomputed, drop_list=[])` | [`b35b41e8…`](https://stellar.expert/explorer/testnet/tx/b35b41e86fe143b898f1b675d7374a5e7c35919dd0a16cbfd9dc8c9cb4be7d1f) |
| 10 | Mock oracle deploy (wasm `66c0b87b…`) | [`fc386eb5…`](https://stellar.expert/explorer/testnet/tx/fc386eb539f8bcf062af3752ca80817ecd85655be0d7d9565bcbc2a1fa1bdf06) |
| 11 | Oracle `set_data(admin, Other(USD), [Stellar(USDC), Stellar(XLM)], 7, 300)` | [`4d15e616…`](https://stellar.expert/explorer/testnet/tx/4d15e616da01e72e95c33f52d17bdc0df876623dabdb0a188f1a4890a5a1b741) |
| 12 | Oracle `set_price_stable([1.00, 0.10])` | [`116b82e1…`](https://stellar.expert/explorer/testnet/tx/116b82e16da7f6669f0a59decebec97caeb73376449c7544301ff12684c6d53a) |
| 13 | Pool deploy via our factory (`take_rate 10%, max_positions 4, min_collateral 0`) → status 6 | [`7d33842d…`](https://stellar.expert/explorer/testnet/tx/7d33842d5b654b40e4fd96364a20d609ab20ed93013aa6278ff973d98e65fa8e) |
| 14 | `queue_set_reserve(USDC, index 0)` | [`26cd82fd…`](https://stellar.expert/explorer/testnet/tx/26cd82fd5cd73754ca677f4754ce5698446d86043f3aee97b3ffb1a7b980e481) |
| 15 | `set_reserve(USDC)` (same minute: no timelock in Setup) | [`74000cd0…`](https://stellar.expert/explorer/testnet/tx/74000cd0c96611235e463b2b4d31d9b397162b34c4ebf0e93503d23e4ca88682) |
| 16 | `queue_set_reserve(XLM, index 1)` | [`ad173fa1…`](https://stellar.expert/explorer/testnet/tx/ad173fa12acabd9757da062eca635d683f3e50cdc950113afe43aa187c300545) |
| 17 | `set_reserve(XLM)` | [`2ed7fe5f…`](https://stellar.expert/explorer/testnet/tx/2ed7fe5f9d489262a159957687472f3cd4083ac0fe7966b4ef804cbc21c5c590) |
| 18 | Backstop `deposit(admin, pool, 100 LP)` (all LP) | [`12437b00…`](https://stellar.expert/explorer/testnet/tx/12437b00252331836f3365b73b4aa4b00fb5ec08f34a44037539ad8717b17420) |
| 19 | Pool `set_status(0)` → **admin active** | [`7a2ea905…`](https://stellar.expert/explorer/testnet/tx/7a2ea90559f011f184a40601c48e4ac6460cec0dd817471e6ff5cc4e3d53fdcc) |
| 20 | Lender `submit([Supply 10,000 USDC])` | [`6a8da39f…`](https://stellar.expert/explorer/testnet/tx/6a8da39fe17c8cac99328a69ab039435be3de6597ac40e1472b3ab4d066bf1aa) |
| 21 | Borrower `submit([SupplyCollateral 5,000 XLM, Borrow 100 USDC])` | [`68d71090…`](https://stellar.expert/explorer/testnet/tx/68d710903684effbf3a83accc9efdc8eb88e44c73ec1a0d99a44201b7e38fbd8) |

## Contract ids

| Contract | Id |
|---|---|
| BLND-like SAC (`BLND:GASEE6QD…`) | `CD6YTOCVB7AKHYH4LTOX465KRZAU553MDHDRSEHOYY7654FFP5XNDEUZ` |
| USDC-like SAC (`USDC:GASEE6QD…`) | `CCJ3Y6PLLIWUWXVJG5R4RJ27A3DLIDRW5RA73MZITGHEERZ42U6PQE3P` |
| Native XLM SAC (already on testnet) | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| Comet BLND/USDC 80/20 | `CAVJAV4TSFFAOIE53DJXGVWX6LYF4DKHPSSKZJFWBZ7E2BPDTQDWDK6U` |
| Emitter | `CDIZXXZVM3PCIGJY77BROVZYXIPDS3CPQXMXP5WWUIA4CB57MYP3CBGC` |
| Backstop v2 | `CCG3RUO7GUIJMOQ5K65365Z36EVHCZ2SEYKJTYWOLBXZBLXYSZBCTXS4` |
| Pool factory v2 | `CACSYROUMBLVMQWOXV4IOIHSWSQSVDADYSJ2GRW3DPFEAUFIR7ZLDW4N` |
| Mock oracle | `CABVQHHOO7OTMLD3OQNLRZGHTGTGKLK7NIALTYUFVR6LWESVL4HFP3DU` |
| Lending pool v2 (`seedbed-s02`) | `CCMOOYBHOUSGPZXSKBH22ROUXXTOR7AVEKFTWUBDCPXCBRETGEPSENH5` |

Accounts: issuer `GASEE6QDNT3DBEUVEGXQGAVDF67T3LN2UNSJSTE2ILVIKCELPZ57V5A3`, admin
`GBTE42AZQWO5MNCACYA2QOKB7SLVEETEORE24H32FGVMEBU5TYDLEMCS`, lender
`GAA5TNMQTBOOWTC6Q45EYIZ7OSB3DPGXEVCNOXEORJH6VCC7T4ANBMH7`, borrower
`GDQELG6ITX33SJMYIHWX7AUX6MOQEN2YPDFSWAAVONFKXNUEGURWMBTL`.

## Gotchas

- **Constructor cycle.** The backstop constructor needs the factory id and the factory constructor needs the backstop id.
  Both ids are precomputed with `sha256(HashIdPreimage.envelopeTypeContractId({networkId, fromAddress(deployer, salt)}))`
  (`contractIdFor` in `src/blend.ts`) and deployed with `Operation.createCustomContract({ address, wasmHash, salt,
  constructorArgs })`. `deployWasm` asserts the returned id equals the precomputed one. The emitter also takes the
  precomputed backstop id in `initialize`.
- **Reserves in Setup are immediate.** `queue_set_reserve` sets `unlock_time = now` while the pool status is 6 (Setup),
  so `set_reserve` works in the next tx. After the pool leaves Setup a new reserve has a **1-week** timelock
  (`set_reserve` → `#1203 InitNotUnlocked`). So add every reserve before activating.
- **Backstop threshold** (pool `status.rs`): `(blnd⁴ · usdc) / 100k⁵ ≥ 1`, in whole units of the pool's share of the
  comet's underlying. 1M BLND + 25k USDC in a comet, with all LP deposited, passes by ~2,500×. Below it,
  `set_status(0)` fails with `#1204 StatusNotAllowed` (the S01 error). `set_status(1)` is never allowed (`#1200
  BadRequest`); 1 is only reached through the permissionless `update_status`.
- **Comet init mints a fixed 100 LP** to the controller whatever the balances, so the size of the backstop is set by the
  comet balances, not by the LP count.
- **Struct encoding.** `#[contracttype]` structs (`PoolInitMeta`, `ReserveConfig`, `Request`) are `ScMap`s with symbol
  keys **sorted**; enums (`Asset::Stellar(addr)`, `Asset::Other(sym)`) are `ScVec([symbol, value])`.
- **Borrower needs a trustline** to the borrowed classic asset, or the SAC transfer out of the pool fails.
- **Oracle staleness.** The pool rejects prices older than 24 h (`#1210 InvalidPrice`). `set_price_stable` stamps the
  current time, so a long-lived scenario must refresh prices (or `apply` re-runs it).
- **Not done, on purpose:** the comet controller stays with admin (Blend's own script hands it to a dead address); BLND
  admin is not moved to the emitter, so `emitter.distribute` / emissions will not work; the pool is not in the backstop
  reward zone. None of these is needed for supply/borrow.
- **TTL.** The deployed instances get the default TTL; a long-lived stack needs the same keep-alive the other seedbed
  contracts use.

## Decision

**Reliable enough to expose as a `blend:` section.** It ran end to end on the first attempt, uses only wasm already on
testnet, needs no shared admin rights, and costs ~21 transactions (~2 min). The lending part is generic, so the YAML only
needs the pool shape; seedbed fills in the stack (own BLND-like/USDC-like assets, comet, emitter, backstop, factory,
mock oracle) behind the scenes.

Minimal YAML:

```yaml
blend:
  stack:                       # optional; defaults shown. Deployed once per scenario.
    backstop: { blnd: 1000000, usdc: 25000 }   # comet seed, must pass blnd^4*usdc >= 1e25
  oracle:                      # mock oracle prices in USD
    USDC: 1
    XLM: 0.10
  pools:
    - name: main
      reserves:                # order = reserve index; all added while in Setup
        - { asset: USDC, preset: stable }      # STABLE_RESERVE (c/l 0.95)
        - { asset: XLM,  preset: volatile }    # VOLATILE_RESERVE (c/l 0.90)
      positions:               # optional seeding via pool.submit
        - { account: lender,   supply: { USDC: 10000 } }
        - { account: borrower, collateral: { XLM: 5000 }, borrow: { USDC: 100 } }
```

Planner/executor mapping: `deployBlendStack` → `deployMockOracle` → `deployBlendPool` (per pool) → `seedBlendPool`
(per position). Asset names refer to `assets:` (USDC-like is the scenario's own USDC; BLND-like is created implicitly).
Open for the integration: convergence (read state back from `get_config`, `get_reserve_list`, `get_positions` instead of a
state file), and refreshing oracle prices on each `apply`.

## Addendum (Dec 31, 2026): which Blend version?

Builders were told to use Blend v2.1, not v2, and that the v2 backstop has a known exploit. What we checked, read-only:
- `blend-capital/blend-contracts-v2` has releases and tags only for `v2.0.0` (pool, pool-factory, backstop). There is
  no v2.1 tag. Its `main` branch has had no contract changes since August 2025.
- `blend-capital/blend-utils` `testnet.contracts.json` was last redeployed on Dec 18, 2025. It lists `poolFactoryV2`,
  `backstopV2` and `lendingPoolV2`, the same hashes as `BLEND_TESTNET_WASM` in `src/blend.ts`.

Decision: keep those hashes. Seedbed's stack is private to a seed, testnet only, and its backstop holds only the
scenario's own look-alike BLND and USDC, so it is a test fixture, not a place for value. Once Blend publishes v2.1 wasm
on testnet, switch the hashes in `BLEND_TESTNET_WASM` and re-run `docs/evidence/blend-deterministic-addresses.sh`.
