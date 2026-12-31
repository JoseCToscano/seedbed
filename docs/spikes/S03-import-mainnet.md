# S03: Can seedbed copy a real mainnet market's shape onto testnet?

**Date:** 2026-12-31 (time box: 1 h). **Networks:** Stellar mainnet, read-only; public testnet for the copy.

## Question

Can we read a live mainnet market without keys (SDEX order book depth and a classic AMM pool) and turn it into a
`seedbed.yaml` that reproduces its shape on testnet with look-alike assets?

## What we did

- `GET https://horizon.stellar.org/order_book` for Circle's EURC/USDC and for XLM/USDC (20 levels a side), and
  `GET /liquidity_pools?reserves=A,B` for the pool. Both returned full data at ledger 66278929. The raw reads are
  committed as `test/fixtures/mainnet-*.json`.
- Horizon's bid `amount` is in the quote asset, so the base amount is `amount / price`. Horizon also aggregates
  offers by price, and two offers can share a 7-decimal price.
- The book format was a curve (mid, spread, levels, step, depth). It can't hold arbitrary levels, so books now also
  take explicit `offers: { asks: [[price, amount]], bids: [...] }`.

## Result

Feasible. The EURC/USDC top 10 a side fits testnet unscaled. XLM/USDC is scaled by one factor so a side stays under
3,000 XLM (friendbot gives 10,000). Applied live on testnet, every level landed at the mainnet price and size
([log](../evidence/cli-import-mainnet-eurc-usdc.txt)).

## Decision

Ship `seedbed import` (CLI) and `seedbed_import_market` (MCP) for SDEX books and classic AMM pools. Soroswap pairs are
left out: their mainnet reserves need contract reads, and a testnet pair from seedbed already takes any ratio.
