import { Keypair } from "@stellar/stellar-sdk";
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import type { Scenario } from "./scenario.js";
import type { ChainState, Plan, Resolved } from "./types.js";
import { deriveKeypair, loadSeed } from "./keys.js";
import { plan, resolve, describeAction, poolIdFor } from "./planner.js";
import { readChain, sacAddress } from "./chain.js";
import { execute, type TxRecord } from "./executor.js";
import { blendAddresses } from "./blend.js";
import { createHash } from "node:crypto";

export const EXPLORER = "https://stellar.expert/explorer/testnet";

export interface Ctx { scenario: Scenario; resolved: Resolved; keys: Map<string, Keypair> }

export function context(scenario: Scenario, seedDir = ".seedbed"): Ctx {
  const seed = loadSeed(seedDir);
  const kps = Object.fromEntries(scenario.accounts.map((a) => [a, deriveKeypair(seed, scenario.name, a)]));
  const resolved = resolve(scenario, (a) => kps[a].publicKey());
  if (scenario.blend) {
    const saltOf = (part: string) => createHash("sha256").update(seed).update(`|${scenario.name}|blend:${part}`).digest();
    resolved.blend = blendAddresses(resolved.accounts[scenario.blend.admin ?? scenario.accounts[0]], saltOf, scenario.blend.pools.map((p) => p.name));
  }
  return { scenario, resolved, keys: new Map(Object.values(kps).map((k) => [k.publicKey(), k])) };
}

export async function planFor(ctx: Ctx): Promise<{ plan: Plan; chain: ChainState; lines: string[] }> {
  const chain = await readChain(ctx.scenario, ctx.resolved);
  const p = plan(ctx.scenario, ctx.resolved, chain);
  return { plan: p, chain, lines: p.actions.map((a) => describeAction(a, ctx.resolved)) };
}

export interface Lock {
  scenario: string;
  network: "testnet";
  updated: string;
  accounts: Record<string, string>;
  assets: Record<string, { asset: string; issuer: string; sac: string | null }>;
  books: { pair: string; maker: string; offers: string[] }[];
  amm: { pair: string; pool_id: string; reserves?: string[] }[];
  soroswap: { pair: string; address: string | null }[];
  blend?: { comet: string; emitter: string; backstop: string; pool_factory: string; oracle: string; pools: Record<string, { address: string; status: number | null }> };
  last_apply: { at: string; txs: { hash: string; url: string; summary: string[] }[] } | null;
}

export function buildLock(ctx: Ctx, chain: ChainState, txs: TxRecord[] | null, prev?: Lock): Lock {
  const { scenario: s, resolved: r } = ctx;
  return {
    scenario: s.name,
    network: "testnet",
    updated: new Date().toISOString(),
    accounts: r.accounts,
    assets: Object.fromEntries(Object.entries(s.assets).map(([c, a]) => [c, { asset: r.assets[c], issuer: r.accounts[a.issuer], sac: a.sac && chain.sacs[r.assets[c]] ? sacAddress(r.assets[c]) : null }])),
    books: s.books.map((b) => {
      const [base, quote] = b.pair.split("/").map((c) => r.assets[c]);
      const offers = (chain.accounts[r.accounts[b.maker]]?.offers ?? []).filter((o) => [base, quote].includes(o.selling) && [base, quote].includes(o.buying)).map((o) => o.id);
      return { pair: b.pair, maker: r.accounts[b.maker], offers };
    }),
    amm: s.amm.map((p) => ({ pair: p.pair, pool_id: poolIdFor(...(p.pair.split("/").map((c) => r.assets[c]) as [string, string])).id })),
    soroswap: s.soroswap.map((p) => ({ pair: p.pair, address: chain.soroswap[p.pair.split("/").map((c) => r.assets[c]).join("|")]?.address ?? null })),
    blend: r.blend ? {
      comet: r.blend.comet, emitter: r.blend.emitter, backstop: r.blend.backstop, pool_factory: r.blend.factory, oracle: r.blend.oracle,
      pools: Object.fromEntries(Object.entries(r.blend.pools).map(([n, a]) => [n, { address: a, status: chain.blend?.pools[n]?.status ?? null }])),
    } : undefined,
    last_apply: txs ? { at: new Date().toISOString(), txs: txs.filter((t) => t.hash).map((t) => ({ hash: t.hash, url: `${EXPLORER}/tx/${t.hash}`, summary: t.summary })) } : prev?.last_apply ?? null,
  };
}

/** Refuse to touch a scenario whose lock was written with a different seed (e.g. run from another directory). */
export function checkLock(ctx: Ctx, lockPath: string) {
  const lock = readLock(lockPath);
  if (!lock || lock.scenario !== ctx.scenario.name) return;
  const diff = Object.entries(ctx.resolved.accounts).filter(([n, a]) => lock.accounts[n] && lock.accounts[n] !== a).map(([n]) => n);
  if (diff.length) throw new Error(`${lockPath} lists different addresses for ${diff.join(", ")}: this seed is not the one that built it. Run from the same directory, pass --seed-dir, or set SEEDBED_SEED.`);
}

export const readLock = (path: string): Lock | undefined => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined);

/**
 * Plan -> execute until nothing is left (bounded). Later passes pick up work that depends on what earlier passes created,
 * e.g. the TTL of a new SAC or Soroswap pair, which RPC may only report a few seconds after creation.
 */
export async function converge<P extends { plan: Plan; lines: string[] }, T>(
  planOnce: () => Promise<P>, run: (actions: Plan["actions"]) => Promise<T[]>, opts: { maxPasses?: number; settleMs?: number } = {},
): Promise<{ first: P; last: P; applied: string[]; txs: T[] }> {
  const max = opts.maxPasses ?? 4;
  const first = await planOnce();
  let last = first;
  const applied: string[] = [], txs: T[] = [];
  for (let pass = 0; pass < max && last.plan.actions.length; pass++) {
    txs.push(...(await run(last.plan.actions)));
    applied.push(...last.lines);
    if (opts.settleMs) await new Promise((r) => setTimeout(r, opts.settleMs));
    last = await planOnce();
  }
  return { first, last, applied, txs };
}

export async function applyFor(ctx: Ctx, lockPath: string | null, onTx?: (t: TxRecord) => void) {
  const feePayer = ctx.resolved.accounts[ctx.scenario.accounts[0]];
  const { first, last, applied, txs } = await converge(() => planFor(ctx), (actions) => execute(actions, ctx.resolved, ctx.keys, feePayer, onTx), { settleMs: 3000 });
  const lock = buildLock(ctx, last.chain, txs.length ? txs : null, lockPath ? readLock(lockPath) : undefined);
  if (lockPath) writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
  return { applied, warnings: first.plan.warnings, txs, remaining: last.lines, lock };
}

/** Write secret keys for local test code. Returns the path; never prints secrets. */
export function writeEnvFile(ctx: Ctx, path: string): string {
  const lines = ctx.scenario.accounts.map((a) => {
    const kp = ctx.keys.get(ctx.resolved.accounts[a])!;
    const up = a.toUpperCase().replace(/-/g, "_");
    return `SEEDBED_${up}_PUBLIC=${kp.publicKey()}\nSEEDBED_${up}_SECRET=${kp.secret()}`;
  });
  writeFileSync(path, lines.join("\n") + "\n", { mode: 0o600 });
  return path;
}

/** Tear down: up to 3 rounds of destroyActions until nothing is left. */
export async function destroyFor(ctx: Ctx, onTx?: (t: TxRecord) => void) {
  const { destroyActions } = await import("./destroy.js");
  const feePayer = ctx.resolved.accounts[ctx.scenario.accounts[0]];
  const txs: TxRecord[] = [];
  for (let round = 0; round < 3; round++) {
    const { chain } = await planFor(ctx);
    const actions = destroyActions(ctx.scenario, ctx.resolved, chain);
    if (!actions.length) return txs;
    txs.push(...(await execute(actions, ctx.resolved, ctx.keys, feePayer, onTx)));
  }
  return txs;
}

/** Diagnose the scenario's environment: what is broken or about to break, and the command that fixes it. */
export async function doctorFor(ctx: Ctx, lockPath: string | null) {
  const { diagnose } = await import("./doctor.js");
  if (lockPath) {
    try { checkLock(ctx, lockPath); } catch (e: any) {
      return [{ level: "error" as const, area: "seed", message: e.message }]; // every read would be about someone else's addresses
    }
  }
  const { plan, chain } = await planFor(ctx);
  return diagnose(ctx.scenario, ctx.resolved, chain, plan, lockPath ? readLock(lockPath)?.accounts : undefined);
}
