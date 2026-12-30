# Video script (60–90 s, real terminal output only)

Rules: every frame is a real terminal or a real stellar.expert page. Don't speed up tx confirmation without an on-screen
"sped up" label. Record at 1280×800 with a large terminal font. Use a fresh scenario name so the first apply really creates
everything (e.g. copy examples/stablecoin-fx.yaml to demo.yaml and set `name: demo-<date>`).

| t | Screen | Voice-over |
|---|---|---|
| 0–8 s | Hackathon chat quotes as plain text cards: "EURC hard to get", "Blend backstop needs ~245k BLND", "testnet reset broke my demo" | "Every Stellar testnet demo starts with an afternoon of setup. And it breaks on reset day." |
| 8–18 s | `cat demo.yaml` (assets, book, amm, soroswap) | "Seedbed: describe the economy your app needs in one file." |
| 18–32 s | `pnpm seedbed plan -f demo.yaml` then `apply` scrolling real tx hashes | "Plan shows the diff. Apply builds it on testnet: wallets, USDC and EURC with their contracts, an order book around 1.08, an AMM pool and a Soroswap pair." |
| 32–38 s | Click one tx link → stellar.expert shows the offers | "Real transactions." |
| 38–44 s | `pnpm seedbed apply -f demo.yaml` → "No changes." | "Run it again: nothing to do. It's idempotent." |
| 44–60 s | `cat examples/lending-demo.yaml` blend section, then the tail of `docs/evidence/cli-lending-demo-blend.txt` (set_status(0), supply, borrow) | "The hard one: an active Blend lending pool, without anyone's BLND. Seedbed deploys a private Blend stack from the wasm already on testnet, activates the pool, and a borrower takes 10,000 USDC against 1 BTC." |
| 60–72 s | `pnpm tsx scripts/mcp-client.ts` output: `seedbed_market` and `seedbed_lending_pool` returning addresses | "Agents get the same thing over MCP: ask for a market or a lending pool, get addresses back. Secret keys never enter the model's context." |
| 72–82 s | `seedbed destroy --yes` then `seedbed reset-recover` showing the same G… addresses | "And after a testnet reset, reset-recover rebuilds everything at the same addresses." |
| 82–90 s | README top + repo URL | "Seedbed. Open source, MIT. Link below." |
