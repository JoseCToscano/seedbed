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
  keep_alive_days: z.number().int().min(1).max(90).default(30),
  assets: z.record(code, z.object({
    issuer: name,
    sac: z.boolean().default(false),
    /** Extra free balance per holder, on top of what books and pools need. */
    distribute: z.record(name, amount).default({}),
  })).default({}),
  books: z.array(z.object({
    pair,
    maker: name,
    mid: z.number().positive(),
    spread_bps: z.number().positive().default(20),
    levels: z.number().int().min(1).max(50).default(5),
    step_bps: z.number().positive().default(10),
    /** Total base-asset amount per side. */
    depth: z.number().positive(),
    shape: z.enum(["flat", "linear"]).default("flat"),
  })).default([]),
  amm: z.array(z.object({ pair, provider: name, amounts: z.tuple([amount, amount]) })).default([]),
  soroswap: z.array(z.object({ pair, provider: name, amounts: z.tuple([amount, amount]) })).default([]),
}).superRefine((s, ctx) => {
  const accts = new Set(s.accounts);
  const known = (n: string, path: (string | number)[]) => { if (!accts.has(n)) ctx.addIssue({ code: "custom", message: `unknown account "${n}"`, path }); };
  const asset = (c: string, path: (string | number)[]) => { if (c !== "XLM" && !s.assets[c]) ctx.addIssue({ code: "custom", message: `unknown asset "${c}" (declare it under assets, or use XLM)`, path }); };
  for (const [c, a] of Object.entries(s.assets)) { known(a.issuer, ["assets", c, "issuer"]); for (const h of Object.keys(a.distribute)) known(h, ["assets", c, "distribute", h]); }
  s.books.forEach((b, i) => { known(b.maker, ["books", i, "maker"]); b.pair.split("/").forEach((c) => asset(c, ["books", i, "pair"])); });
  s.amm.forEach((p, i) => { known(p.provider, ["amm", i, "provider"]); p.pair.split("/").forEach((c) => asset(c, ["amm", i, "pair"])); });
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
  return r.data;
}

export const loadScenario = (path: string) => parseScenario(readFileSync(path, "utf8"));
