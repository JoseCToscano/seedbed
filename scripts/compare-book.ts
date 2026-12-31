// Side by side: the levels a scenario asks for (e.g. imported from mainnet) and the book on testnet right now.
// Usage: pnpm tsx scripts/compare-book.ts examples/mainnet-eurc-usdc.yaml
import { loadScenario } from "../src/scenario.js";
import { context } from "../src/engine.js";
import { bookOffers } from "../src/book.js";
import { horizon } from "../src/net.js";
import { toAsset } from "../src/planner.js";

const file = process.argv[2] ?? "seedbed.yaml";
const ctx = context(loadScenario(file));
let ok = true;
for (const b of ctx.scenario.books) {
  const [base, quote] = b.pair.split("/").map((c) => toAsset(ctx.resolved.assets[c]));
  const ob = await horizon.orderbook(base, quote).limit(50).call();
  // Horizon: ask amounts are base units; bid amounts are quote units
  const live = { ask: ob.asks.map((l) => [Number(l.price), Number(l.amount)]), bid: ob.bids.map((l) => [Number(l.price), Number(l.amount) / Number(l.price)]) };
  console.log(`${b.pair} on testnet (Horizon order_book)\n side  wanted price  wanted ${b.pair.split("/")[0]}   testnet price  testnet ${b.pair.split("/")[0]}`);
  for (const side of ["ask", "bid"] as const) {
    const want = bookOffers(b).filter((o) => o.side === side).map((o) => [Number(o.price), Number(o.amount)]);
    // Horizon aggregates levels by price, so sum the wanted amounts per price too
    const agg = new Map<string, number>();
    for (const [p, a] of want) agg.set(p.toFixed(7), (agg.get(p.toFixed(7)) ?? 0) + a);
    for (const [p, a] of [...agg].sort((x, y) => (side === "ask" ? Number(x[0]) - Number(y[0]) : Number(y[0]) - Number(x[0])))) {
      const got = live[side].find(([lp]) => Math.abs(lp - Number(p)) < 1e-7);
      const match = !!got && Math.abs(got[1] - a) <= Math.max(1e-6, a * 1e-6);
      ok &&= match;
      console.log(` ${side}   ${p.padStart(12)}  ${a.toFixed(7).padStart(14)}   ${(got ? got[0].toFixed(7) : "-").padStart(13)}  ${(got ? got[1].toFixed(7) : "-").padStart(14)}  ${match ? "match" : "DIFF"}`);
    }
  }
}
console.log(ok ? "\nEvery wanted level is on the testnet book at the same price and size." : "\nSome levels differ.");
process.exitCode = ok ? 0 : 1;
