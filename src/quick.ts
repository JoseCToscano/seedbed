import { validateScenario, type Scenario } from "./scenario.js";

export interface MarketRequest {
  base: string;
  quote: string;
  mid: number;
  depth: number;
  spread_bps?: number;
  levels?: number;
  step_bps?: number;
  amm?: boolean;
  soroswap?: boolean;
  trader_balance?: number;
  name?: string;
}

/** "Give me EURC/USDC at 1.08 with 10k depth" -> a full scenario. XLM can be either side. */
export function marketScenario(m: MarketRequest): Scenario {
  const issued = [m.base, m.quote].filter((c) => c !== "XLM");
  const name = (m.name ?? `${m.base}-${m.quote}`).toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 32);
  const tb = m.trader_balance ?? 1000;
  // pool sizes: 10% of book depth, priced at mid
  const poolAmounts: [number, number] = [m.depth / 10, +((m.depth / 10) * m.mid).toFixed(7)];
  return validateScenario({
    version: 1,
    name: /^[a-z]/.test(name) ? name : `m-${name}`.slice(0, 32),
    accounts: ["issuer", "maker", "trader"],
    assets: Object.fromEntries(issued.map((c) => [c, { issuer: "issuer", sac: true, distribute: { trader: tb } }])),
    books: [{ pair: `${m.base}/${m.quote}`, maker: "maker", mid: m.mid, spread_bps: m.spread_bps ?? 20, levels: m.levels ?? 5, step_bps: m.step_bps ?? 10, depth: m.depth, shape: "linear" }],
    amm: m.amm ? [{ pair: `${m.base}/${m.quote}`, provider: "maker", amounts: poolAmounts }] : [],
    soroswap: m.soroswap ? [{ pair: `${m.base}/${m.quote}`, provider: "maker", amounts: poolAmounts }] : [],
  });
}

export interface WalletsRequest { name?: string; asset: string; wallets: Record<string, number> }

/** Funded wallets holding one issued asset (with SAC), for payment and agent tests. */
export function walletsScenario(w: WalletsRequest): Scenario {
  return validateScenario({
    version: 1,
    name: (w.name ?? `wallets-${w.asset}`).toLowerCase().slice(0, 32),
    accounts: ["issuer", ...Object.keys(w.wallets)],
    assets: w.asset === "XLM" ? {} : { [w.asset]: { issuer: "issuer", sac: true, distribute: w.wallets } },
  });
}
