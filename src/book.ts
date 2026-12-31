export interface BookSpec {
  mid?: number;
  spread_bps: number;
  levels: number;
  step_bps: number;
  depth?: number;
  shape: "flat" | "linear";
  offers?: { asks: [number, number][]; bids: [number, number][] };
}
export interface BookOffer { side: "ask" | "bid"; price: string; amount: string }

/** Turns a depth curve into concrete offers. Prices are quote per base; amounts are base units. */
export function bookOffers(b: BookSpec): BookOffer[] {
  if (b.offers) {
    const side = (side: "ask" | "bid", l: [number, number][]) => l.map(([p, a]) => ({ side, price: p.toFixed(7), amount: a.toFixed(7) }));
    const out = [...side("ask", b.offers.asks), ...side("bid", b.offers.bids)];
    const bestAsk = Math.min(...b.offers.asks.map((x) => x[0])), bestBid = Math.max(...b.offers.bids.map((x) => x[0]));
    if (bestAsk <= bestBid) throw new Error(`book crosses itself: best ask ${bestAsk} <= best bid ${bestBid}`);
    return out;
  }
  const mid = b.mid!, depth = b.depth!;
  if (!(b.spread_bps > 0)) throw new Error("spread_bps must be > 0 (a zero spread makes the maker cross itself)");
  const weights = Array.from({ length: b.levels }, (_, i) => (b.shape === "linear" ? i + 1 : 1));
  const total = weights.reduce((a, w) => a + w, 0);
  const out: BookOffer[] = [];
  for (const side of ["ask", "bid"] as const) {
    weights.forEach((w, i) => {
      const off = (b.spread_bps / 2 + i * b.step_bps) / 10_000;
      const price = mid * (side === "ask" ? 1 + off : 1 - off);
      if (price <= 0) throw new Error(`book level ${i} has a non-positive bid price; reduce levels or step_bps`);
      out.push({ side, price: price.toFixed(7), amount: ((depth * w) / total).toFixed(7) });
    });
  }
  return out;
}
