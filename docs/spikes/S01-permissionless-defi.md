# S01: What can be seeded on Stellar testnet with no admin rights?

**Date:** 2026-12-30 (time box: 1 h). **Network:** public testnet (`Test SDF Network ; September 2015`).
**Method:** fresh keypairs funded by friendbot, scripts in [`docs/spikes/scripts/`](scripts) using `@stellar/stellar-sdk` 17.5.0.
Every claim below is backed by a real testnet transaction.

## Answer

| Primitive | Permissionless? | Evidence (testnet tx) |
|---|---|---|
| Issue a classic asset (any code, own issuer) | **Yes** | [`c029b6c0…`](https://stellar.expert/explorer/testnet/tx/c029b6c059f1327a766bd596459a348bfd069223691fabeaed17c766450b14bd) trustline + mint + offer in one tx |
| Trustlines + distribution | **Yes** | same tx |
| SDEX offers (order book) | **Yes** | same tx (`manageSellOffer`) |
| Classic AMM pool (`liquidityPoolDeposit`) | **Yes** | [`b5319867…`](https://stellar.expert/explorer/testnet/tx/b531986793a8ef29048b5ae93dfaaf484bee4e843968f7a55f8f4b536d1da287) |
| Deploy the SAC for a classic asset | **Yes** (anyone can deploy it, for any asset) | [`586cd247…`](https://stellar.expert/explorer/testnet/tx/586cd247afed5c568d00701679b8ed65344c764b422505a723250caf19e8ca7d) |
| Soroswap pair (router `add_liquidity` creates the pair) | **Yes** | [`d8da0e54…`](https://stellar.expert/explorer/testnet/tx/d8da0e5418c71643e1a50990f548ef411d02ec192aaeec5a309644cf3b6b5887) → pair `CDLYX7HXIREYUBB3EF4HE2CKCGHLDQ75TE5HC2T7TG3XTMJD6GPRIGCG` (factory had 1,783 pairs) |
| Blend v2 pool **deploy** via the official testnet pool factory | **Yes** | [`afddc00d…`](https://stellar.expert/explorer/testnet/tx/afddc00d0489b9dcbd839f81cabdaa05450f0eef92da63611488b9b593e96f5a) → pool starts in status 6 (Setup) |
| Blend v2 pool **activation** (status 0/1, i.e. borrowing) | **No**, without backstop deposits | `set_status(0)` → `Error(Contract, #1204)`; `set_status(1)` → `#1200`. `set_status(3)` (on ice) works: [`35e56f36…`](https://stellar.expert/explorer/testnet/tx/35e56f364df44b6cd6d175b4fc4af78f0327c2cf27af7fae71f577b170ab9d0a). Backstop `pool_data` shows 0 shares. |

## Why Blend activation is blocked

A Blend v2 pool only goes active when its backstop holds enough BLND:USDC comet LP tokens. On the shared testnet
deployment those come from Blend's own BLND and USDC contracts, whose admins are not us. That matches the pain reported in
the Stellar Hacks Telegram group in December 2026 (a backstop needs about 245k testnet BLND; Circle USDC is missing
from the Blend v2.1 testnet pools). There is no permissionless way around it on the shared deployment.

## Decision

- **Baseline scope (certain):** classic assets + SACs, funded wallets, trustlines, SDEX order-book curves, classic AMM pools.
- **Second tier:** Soroswap pairs (router `add_liquidity` with SAC addresses) — permissionless, confirmed.
- **Blend:** `seedbed` can deploy a Blend pool in Setup/on-ice state on the shared deployment (useful for UI work, no
  borrowing). Full borrowing needs a self-deployed Blend stack (backstop, emitter, comet, pool factory deployed from the wasm
  hashes already on testnet, with our own BLND-like token). That was a stretch goal at the time.
- **Superseded:** [S02](S02-own-blend-stack.md) built that private Blend stack through to a real borrow, and seedbed
  ships it as the `blend:` section.
