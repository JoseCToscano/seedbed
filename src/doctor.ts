// `seedbed doctor`: why a testnet environment is broken (or about to break) and what fixes it.
// Plan says what apply would change; doctor explains it and forecasts what breaks next: rent running out, Blend's
// oracle prices going stale, the fee payer running dry.
import type { Scenario } from "./scenario.js";
import type { ChainState, Plan, Resolved } from "./types.js";
import { LEDGERS_PER_DAY, describeAction } from "./planner.js";
import { POOL_STATUS } from "./blend.js";
import { toStroops } from "./amount.js";
import { bookOffers } from "./book.js";

export interface Finding { level: "error" | "warn" | "ok"; area: string; message: string; fix?: string }

const days = (ledgers: number) => (ledgers / LEDGERS_PER_DAY).toFixed(1);
const BLEND_MAX_PRICE_AGE = 24 * 3600; // Blend pools reject oracle prices older than this

/** Pure: scenario + chain state + the plan for it -> findings, worst first. `lockAccounts` = accounts the lock file lists. */
export function diagnose(s: Scenario, r: Resolved, chain: ChainState, plan: Plan, lockAccounts?: Record<string, string>): Finding[] {
  const out: Finding[] = [];
  const add = (f: Finding) => out.push(f);
  const nameOf = Object.fromEntries(Object.entries(r.accounts).map(([n, a]) => [a, n]));

  const missing = s.accounts.filter((n) => !chain.accounts[r.accounts[n]]);
  if (missing.length === s.accounts.length && lockAccounts && Object.keys(lockAccounts).length) {
    add({ level: "error", area: "accounts", message: `all ${missing.length} accounts are gone although the lock lists them: testnet was reset`, fix: "seedbed reset-recover (same addresses)" });
  } else if (missing.length) {
    add({ level: "error", area: "accounts", message: `${missing.length} account(s) do not exist: ${missing.join(", ")}`, fix: "seedbed apply" });
  } else add({ level: "ok", area: "accounts", message: `${s.accounts.length} accounts exist` });

  const payer = chain.accounts[r.accounts[s.accounts[0]]];
  if (payer && toStroops(payer.balances.native ?? "0") < toStroops("100")) {
    add({ level: "warn", area: "fees", message: `${s.accounts[0]} pays every fee and holds ${payer.balances.native} XLM; friendbot only funds new accounts`, fix: "send it XLM, or destroy and re-apply" });
  }

  const keep = s.keep_alive_days * LEDGERS_PER_DAY;
  const ttl = Object.entries(chain.ttl ?? {});
  for (const [c, left] of ttl) {
    if (left <= 0) add({ level: "error", area: "rent", message: `contract ${c.slice(0, 8)}… is archived: every call to it fails until it is restored`, fix: "seedbed apply (restores and extends)" });
    else if (left < keep) add({ level: "warn", area: "rent", message: `contract ${c.slice(0, 8)}… expires in ${days(left)} days (keep_alive_days is ${s.keep_alive_days})`, fix: "seedbed apply" });
  }
  const live = ttl.filter(([, l]) => l > 0).map(([, l]) => l);
  if (live.length && ttl.every(([, l]) => l >= keep)) add({ level: "ok", area: "rent", message: `${ttl.length} contract(s) alive; the first expires in ${days(Math.min(...live))} days` });

  for (const b of s.books) {
    const [base, quote] = b.pair.split("/").map((c) => r.assets[c]);
    const maker = r.accounts[b.maker];
    const touches = plan.actions.filter((a) => (a.kind === "createOffer" && a.account === maker && a.base === base && a.quote === quote)
      || (a.kind === "cancelOffer" && a.account === maker && [base, quote].includes(a.offer.selling) && [base, quote].includes(a.offer.buying)));
    const placed = touches.filter((a) => a.kind === "createOffer").length;
    if (!chain.accounts[maker]) continue;
    const levels = bookOffers(b).length;
    if (touches.length) add({ level: "warn", area: "books", message: `${b.pair}: ${placed} of ${levels} levels missing or off-curve${placed < levels ? " (a taker filled them?)" : ""}`, fix: "seedbed apply (re-places only those levels)" });
    else add({ level: "ok", area: "books", message: `${b.pair}: all ${levels} levels in place` });
  }

  for (const a of plan.actions) {
    if (a.kind === "mint" && chain.accounts[a.to]) add({ level: "warn", area: "balances", message: `${nameOf[a.to] ?? a.to} is short ${a.amount} ${a.asset.split(":")[0]}`, fix: "seedbed apply" });
    if (a.kind === "trust" && chain.accounts[a.account]) add({ level: "warn", area: "balances", message: `${nameOf[a.account]} has no trustline for ${a.asset.split(":")[0]}`, fix: "seedbed apply" });
    if (a.kind === "deploySac" || a.kind === "ammDeposit" || a.kind === "soroswapAdd") add({ level: "warn", area: "contracts", message: describeAction(a, r).replace(/^\+ /, "missing: "), fix: "seedbed apply" });
  }

  if (s.blend && chain.blend) {
    const bl = chain.blend;
    if (!bl.stackReady) add({ level: "error", area: "blend", message: "the private Blend stack is not deployed or not initialised", fix: "seedbed apply" });
    const ages = Object.values(bl.prices).map((p) => bl.now - p.ts);
    const oldest = ages.length ? Math.max(...ages) : 0;
    if (!bl.oracleReady) add({ level: "error", area: "blend", message: "the mock oracle has no price for some reserve", fix: "seedbed apply" });
    else if (oldest > BLEND_MAX_PRICE_AGE) add({ level: "error", area: "blend", message: `oracle prices are ${(oldest / 3600).toFixed(1)} h old: Blend rejects prices older than 24 h, so supply, borrow and withdraw fail`, fix: "seedbed apply (refreshes prices)" });
    else add({ level: "ok", area: "blend", message: `oracle prices are ${(oldest / 3600).toFixed(1)} h old (stale after 24 h)` });
    for (const p of s.blend.pools) {
      const ps = bl.pools[p.name];
      if (!ps?.exists) { add({ level: "error", area: "blend", message: `pool ${p.name} does not exist`, fix: "seedbed apply" }); continue; }
      if (ps.status !== 0 && ps.status !== 1) add({ level: "error", area: "blend", message: `pool ${p.name} is ${POOL_STATUS[ps.status ?? 6] ?? `status ${ps.status}`}, not active`, fix: "seedbed apply" });
      else add({ level: "ok", area: "blend", message: `pool ${p.name} is active` });
      const noPos = p.positions.filter((x) => !ps.positions[r.accounts[x.account]]).map((x) => x.account);
      if (noPos.length) add({ level: "warn", area: "blend", message: `pool ${p.name}: no position yet for ${noPos.join(", ")}`, fix: "seedbed apply" });
    }
  }

  const rank = { error: 0, warn: 1, ok: 2 } as const;
  return out.sort((x, y) => rank[x.level] - rank[y.level]);
}

export function formatFindings(f: Finding[]): string[] {
  const icon = { error: "✗", warn: "!", ok: "✓" } as const;
  const lines = f.map((x) => `${icon[x.level]} ${x.area.padEnd(9)} ${x.message}${x.fix ? `  → ${x.fix}` : ""}`);
  const e = f.filter((x) => x.level === "error").length, w = f.filter((x) => x.level === "warn").length;
  lines.push("", e || w ? `${e} error(s), ${w} warning(s).` : "Healthy.");
  return lines;
}
