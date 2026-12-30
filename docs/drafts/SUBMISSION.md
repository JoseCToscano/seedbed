# DoraHacks submission draft: Seedbed

> Draft only. Jose submits. Repo must be public before judging (it is private now).

**Name:** Seedbed
**Tagline:** Declarative testnet economies for Stellar, with an MCP server.
**Repo:** https://github.com/JoseCToscano/seedbed
**Track/tags:** developer tooling, testnet, DeFi, MCP, agents

## The problem

Every DeFi or payments demo on Stellar testnet starts with the same afternoon of setup, and the hackathon chat shows
where it goes wrong:

- EURC is hard to get on testnet, and Circle's USDC isn't in the Blend testnet pools.
- A Blend v2 pool only goes active with a backstop of about 245k testnet BLND that builders can't mint.
- Testnet resets and expiring contract rent break demos right before judging.

## What Seedbed does

You describe the economy your app needs in one `seedbed.yaml`: assets, wallets, trustlines, SDEX order-book depth, classic
AMM pools, Soroswap pairs and Blend lending pools. `seedbed plan` shows the diff against testnet; `seedbed apply` makes it
real; a second `apply` prints "No changes."

- **Own look-alike assets** (`USDC`, `EURC`, `BTC`, anything) with SACs deployed, minted as freely as you need.
- **Order books from a curve**: mid price, spread, levels, step and depth become real SDEX offers. When a taker eats part of
  the book, the next apply refills it.
- **AMM and Soroswap liquidity** in the same file.
- **Active Blend v2 lending pools without anyone's BLND.** Seedbed deploys a private Blend stack (comet BLND:USDC backstop
  token, emitter, backstop, pool factory, mock oracle) from the wasm Blend already uploaded to testnet. It then adds
  reserves, deposits the backstop, activates the pool, and seeds real supply and borrow positions.
- **Same addresses after a reset.** Every key and contract salt comes from one seed. `seedbed reset-recover` rebuilds the
  whole economy, Blend stack included, at the same addresses.
- **Rent keep-alive.** SAC instances start with about 7 days of TTL. `apply` extends every managed contract instance and
  restores archived ones.
- **MCP server.** An agent can ask for "EURC/USDC at 1.08 with 10k depth" or "an active Blend pool where I can borrow USDC
  against XLM" and get addresses back. Secret keys are written to a local file and never enter the model's context.
- **GitHub Action** that applies a scenario for e2e tests and outputs every address as JSON.

## What's new for Stellar in 2026

We checked first which DeFi primitives can be seeded on testnet with no admin rights (spike S01, every row backed by a
transaction): classic assets, SACs, SDEX, AMM and Soroswap can; Blend pools on the shared deployment can be deployed but
never activated. Spike S02 then showed that a private Blend v2 stack built from the on-chain wasm can be activated and
borrowed from. We did not find an existing tool that packages this.

## Proof (all public testnet)

- `docs/evidence/cli-lending-demo-blend.txt`: about 24 transactions from nothing to an active Blend pool, a 20,000 USDC
  supply and a 10,000 USDC borrow against 1 BTC, then "No changes."
- `docs/evidence/mcp-client-run*.txt`: a scripted MCP client creates a market, repeats the call (0 changes), creates wallets
  and an active lending pool.
- `docs/evidence/cli-destroy-and-reset-recover.txt`: tear down, then rebuild at the same addresses.
- Spikes: `docs/spikes/S01-permissionless-defi.md`, `docs/spikes/S02-own-blend-stack.md`.

## How it's built

TypeScript, `@stellar/stellar-sdk` 17.5.0, the official MCP TypeScript SDK 1.32.3, `zod`, `yaml`. A pure planner
(`plan(scenario, chainState) → actions`) has unit tests for idempotency, partial fills, resets, TTL and Blend. The executor
batches classic ops (up to 100 per tx), runs Soroban calls through RPC, and retries on "try again later" and stale
sequence numbers.

## Limits

Testnet only. The assets are look-alikes from your own issuer, not Circle's. Blend pools live on a private stack with a
mock oracle (no emissions, no reward zone), so they don't appear in Blend's own UI. Each wallet gets 10,000 XLM from
friendbot.

## Team

Jose Toscano (solo).
