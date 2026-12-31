import { z } from "zod";
import { parse } from "yaml";
import { readFileSync } from "node:fs";

const amount = z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d+)?$/)]);
const name = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/, "lowercase name, max 32 chars");
const code = z.string().regex(/^[A-Za-z0-9]{1,12}$/, "1-12 alphanumeric chars");
const pair = z.string().regex(/^[A-Za-z0-9]{1,12}\/[A-Za-z0-9]{1,12}$/, "BASE/QUOTE");

export const ScenarioSchema = z.object({
  version: z.literal(1),
  name,
  accounts: z.array(name).min(1),
  /** Keep every contract instance seedbed manages (SACs, Soroswap pairs) alive for at least this many days. */
  keep_alive_days: z.number().int().min(1).max(89).default(30), // apply extends to 2x; testnet max entry TTL is ~180 days
  assets: z.record(code, z.object({
    issuer: name,
    sac: z.boolean().default(false),
    /** Extra free balance per holder, on top of what books and pools need. */
    distribute: z.record(name, amount).default({}),
  })).default({}),
  books: z.array(z.object({
    pair,
    maker: name,
    mid: z.number().positive().optional(),
    spread_bps: z.number().positive().default(20),
    levels: z.number().int().min(1).max(50).default(5),
    step_bps: z.number().positive().default(10),
    /** Total base-asset amount per side. */
    depth: z.number().positive().optional(),
    shape: z.enum(["flat", "linear"]).default("flat"),
    /** Explicit levels instead of a curve, e.g. written by `seedbed import`: [price in quote per base, base amount]. */
    offers: z.object({
      asks: z.array(z.tuple([z.number().positive(), z.number().positive()])).max(50).default([]),
      bids: z.array(z.tuple([z.number().positive(), z.number().positive()])).max(50).default([]),
    }).optional(),
  }).refine((b) => b.offers ? b.mid === undefined && b.depth === undefined : b.mid !== undefined && b.depth !== undefined,
    "a book takes either mid + depth (a curve) or offers (explicit levels)")).default([]),
  amm: z.array(z.object({ pair, provider: name, amounts: z.tuple([amount, amount]) })).default([]),
  soroswap: z.array(z.object({ pair, provider: name, amounts: z.tuple([amount, amount]) })).default([]),
  /** A private Blend v2 stack (comet, backstop, emitter, pool factory, mock oracle) deployed from Blend's testnet wasm. */
  blend: z.object({
    admin: name.optional(),
    backstop: z.object({ blnd: z.number().positive().default(1_000_000), usdc: z.number().positive().default(25_000) }).default({ blnd: 1_000_000, usdc: 25_000 }),
    /** USD price per token for every reserve asset */
    prices: z.record(code, z.number().positive()),
    pools: z.array(z.object({
      name: z.string().regex(/^[a-z][a-z0-9-]{0,19}$/),
      reserves: z.array(z.object({ asset: code, preset: z.enum(["stable", "volatile"]).default("stable") })).min(1).max(10),
      positions: z.array(z.object({
        account: name,
        supply: z.record(code, amount).default({}),
        collateral: z.record(code, amount).default({}),
        borrow: z.record(code, amount).default({}),
      })).default([]),
    })).min(1),
  }).optional(),
}).superRefine((s, ctx) => {
  const accts = new Set(s.accounts);
  const known = (n: string, path: (string | number)[]) => { if (!accts.has(n)) ctx.addIssue({ code: "custom", message: `unknown account "${n}"`, path }); };
  const asset = (c: string, path: (string | number)[]) => { if (c !== "XLM" && !s.assets[c]) ctx.addIssue({ code: "custom", message: `unknown asset "${c}" (declare it under assets, or use XLM)`, path }); };
  for (const [c, a] of Object.entries(s.assets)) { known(a.issuer, ["assets", c, "issuer"]); for (const h of Object.keys(a.distribute)) known(h, ["assets", c, "distribute", h]); }
  s.books.forEach((b, i) => { known(b.maker, ["books", i, "maker"]); b.pair.split("/").forEach((c) => asset(c, ["books", i, "pair"])); });
  s.amm.forEach((p, i) => { known(p.provider, ["amm", i, "provider"]); p.pair.split("/").forEach((c) => asset(c, ["amm", i, "pair"])); });
  if (s.blend) {
    const b = s.blend;
    if (b.admin) known(b.admin, ["blend", "admin"]);
    const sacOk = (c: string, path: (string | number)[]) => {
      asset(c, path);
      if (c !== "XLM" && s.assets[c] && !s.assets[c].sac) ctx.addIssue({ code: "custom", message: `blend needs sac: true on ${c}`, path });
    };
    if (!s.assets.USDC) ctx.addIssue({ code: "custom", message: "blend needs a USDC asset (sac: true) for the backstop's BLND:USDC comet pool", path: ["blend"] });
    else if (s.assets.USDC.issuer !== (b.admin ?? s.accounts[0])) ctx.addIssue({ code: "custom", message: "blend.admin (default: first account) must be the USDC issuer, so it can mint backstop liquidity", path: ["blend", "admin"] });
    b.pools.forEach((p, i) => {
      p.reserves.forEach((r, j) => { sacOk(r.asset, ["blend", "pools", i, "reserves", j]); if (b.prices[r.asset] === undefined) ctx.addIssue({ code: "custom", message: `no price for ${r.asset} in blend.prices`, path: ["blend", "prices"] }); });
      // Blend rejects borrows that push utilization over max_util (#1207); presets use 95%.
      const sum = (k: "supply" | "borrow", c: string) => p.positions.reduce((t, pos) => t + Number(pos[k][c] ?? 0), 0);
      for (const r of p.reserves) if (sum("borrow", r.asset) > 0.95 * sum("supply", r.asset))
        ctx.addIssue({ code: "custom", message: `pool ${p.name}: borrowing ${sum("borrow", r.asset)} ${r.asset} needs at least ${Math.ceil(sum("borrow", r.asset) / 0.95)} supplied (max utilization 95%)`, path: ["blend", "pools", i, "positions"] });
      p.positions.forEach((pos, j) => {
        known(pos.account, ["blend", "pools", i, "positions", j, "account"]);
        for (const c of [...Object.keys(pos.supply), ...Object.keys(pos.collateral), ...Object.keys(pos.borrow)])
          if (!p.reserves.some((r) => r.asset === c)) ctx.addIssue({ code: "custom", message: `${c} is not a reserve of pool ${p.name}`, path: ["blend", "pools", i, "positions", j] });
      });
    });
  }
  s.soroswap.forEach((p, i) => {
    known(p.provider, ["soroswap", i, "provider"]);
    p.pair.split("/").forEach((c) => { asset(c, ["soroswap", i, "pair"]); if (c !== "XLM" && s.assets[c] && !s.assets[c].sac) ctx.addIssue({ code: "custom", message: `soroswap needs sac: true on ${c}`, path: ["soroswap", i, "pair"] }); });
  });
});

export type Scenario = z.infer<typeof ScenarioSchema>;

export const parseScenario = (text: string): Scenario => validateScenario(parse(text));

export function validateScenario(obj: unknown): Scenario {
  const r = ScenarioSchema.safeParse(obj);
  if (!r.success) throw new Error("invalid scenario:\n" + r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n"));
  const s = r.data;
  // Blend's backstop token is a BLND:USDC comet pool; issue a BLND look-alike from the blend admin unless declared.
  if (s.blend && !s.assets.BLND) s.assets.BLND = { issuer: s.blend.admin ?? s.accounts[0], sac: true, distribute: {} };
  return s;
}

export const loadScenario = (path: string) => parseScenario(readFileSync(path, "utf8"));

/** JSON Schema of the scenario file as written by users (defaults optional). */
export const scenarioJsonSchema = () => ({ title: "seedbed.yaml", ...z.toJSONSchema(ScenarioSchema, { io: "input", unrepresentable: "any" }) });
