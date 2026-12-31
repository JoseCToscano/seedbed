import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { FakeLedger, fastForward } from "./fake-ledger.js";
import { context, applyFor, doctorFor, type Ctx } from "../src/engine.js";
import { loadScenario, parseScenario } from "../src/scenario.js";
import { diagnose, formatFindings } from "../src/doctor.js";
import { blendAddresses } from "../src/blend.js";
import { resolve } from "../src/planner.js";
import { sacAddress } from "../src/chain.js";
import type { ChainState } from "../src/types.js";

let fake: FakeLedger;
const dir = () => mkdtempSync(join(tmpdir(), "sb-doc-"));
beforeEach(() => { vi.useFakeTimers(); fake = new FakeLedger().install(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function built(): Promise<{ ctx: Ctx; lock: string }> {
  const d = dir();
  const ctx = context(loadScenario("examples/stablecoin-fx.yaml"), d);
  const lock = join(d, "stablecoin-fx.lock.json");
  await fastForward(applyFor(ctx, lock));
  return { ctx, lock };
}
const problems = (f: Awaited<ReturnType<typeof doctorFor>>) => f.filter((x) => x.level !== "ok").map((x) => `${x.level} ${x.area}: ${x.message}`);

describe("seedbed doctor on the fake ledger", () => {
  it("a fresh environment is healthy", async () => {
    const { ctx, lock } = await built();
    const f = await fastForward(doctorFor(ctx, lock));
    expect(problems(f)).toEqual([]);
    expect(formatFindings(f).at(-1)).toBe("Healthy.");
  });

  it("finds an archived contract and a filled book level; apply restores both and doctor is healthy again", async () => {
    const { ctx, lock } = await built();
    const sac = fake.s.contracts.get(sacAddress(ctx.resolved.assets.USDC))!;
    sac.liveUntil = fake.ledger - 1; // rent ran out
    const ask = fake.offersOf(ctx.resolved.accounts.maker)[0];
    fake.s.offers.delete(ask.id); // a taker filled it (inventory left with it)
    const acct = fake.acct(ctx.resolved.accounts.maker);
    acct.bal.set(ask.selling, acct.bal.get(ask.selling)! - ask.amount);

    const f = await fastForward(doctorFor(ctx, lock));
    expect(f[0]).toMatchObject({ level: "error", area: "rent", fix: "seedbed apply (restores and extends)" });
    expect(problems(f)).toContainEqual(expect.stringMatching(/^warn books: EURC\/USDC: 1 of 10 levels missing/));
    expect(problems(f)).toContainEqual(expect.stringMatching(/^warn balances: maker is short/));

    await fastForward(applyFor(ctx, lock));
    const restore = fake.accepted.filter((t) => t.tx.operations[0].type === "restoreFootprint");
    expect(restore).toHaveLength(1);
    expect(problems(await fastForward(doctorFor(ctx, lock)))).toEqual([]);
  });

  it("warns days before rent runs out", async () => {
    const { ctx, lock } = await built();
    fake.close(57 * 17_280); // 57 days later: 60-day TTLs have 3 left, under keep_alive_days (30)
    const f = await fastForward(doctorFor(ctx, lock));
    expect(problems(f).filter((p) => p.startsWith("warn rent"))).toHaveLength(3);
    expect(problems(f)[0]).toMatch(/expires in 3\.0 days/);
  });

  it("recognises a testnet reset from the lock file and prescribes reset-recover", async () => {
    const { ctx, lock } = await built();
    fake.reset();
    const f = await fastForward(doctorFor(ctx, lock));
    expect(f[0]).toMatchObject({ level: "error", area: "accounts", fix: "seedbed reset-recover (same addresses)" });
    expect(f[0].message).toMatch(/testnet was reset/);
  });

  it("stops at a seed that did not build this lock instead of diagnosing someone else's addresses", async () => {
    const { lock } = await built();
    const other = context(loadScenario("examples/stablecoin-fx.yaml"), dir());
    const f = await fastForward(doctorFor(other, lock));
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ level: "error", area: "seed" });
  });
});

describe("diagnose: Blend", () => {
  const sc = parseScenario(`
version: 1
name: lend
accounts: [issuer, lender]
assets: { USDC: { issuer: issuer, sac: true } }
blend:
  prices: { USDC: 1 }
  pools: [{ name: main, reserves: [{ asset: USDC }], positions: [{ account: lender, supply: { USDC: 10 } }] }]
`);
  const keys = Object.fromEntries(sc.accounts.map((a) => [a, Keypair.random().publicKey()]));
  const r = { ...resolve(sc, (a) => keys[a]), blend: blendAddresses(keys.issuer, () => Buffer.alloc(32, 1), ["main"]) };
  const now = 1_800_000_000;
  const chain = (ageH: number, status: number): ChainState => ({
    sacs: {}, soroswap: {}, ttl: {},
    accounts: Object.fromEntries(Object.values(keys).map((k) => [k, { balances: { native: "9000.0000000" }, offers: [] }])),
    blend: {
      stackReady: true, oracleReady: true, now,
      prices: { [sacAddress(r.assets.USDC)]: { price: "1.0000000", ts: now - ageH * 3600 } },
      pools: { main: { exists: true, status, reserves: [sacAddress(r.assets.USDC)], backstopShares: "1", positions: { [keys.lender]: true } } },
    },
  });

  it("flags oracle prices older than Blend's 24 h limit and a pool that is not active", () => {
    const f = diagnose(sc, r, chain(30, 6), { actions: [], warnings: [] });
    expect(f.filter((x) => x.level === "error").map((x) => x.message)).toEqual([
      "oracle prices are 30.0 h old: Blend rejects prices older than 24 h, so supply, borrow and withdraw fail",
      "pool main is setup, not active",
    ]);
  });

  it("is healthy with fresh prices and an active pool", () => {
    expect(diagnose(sc, r, chain(2, 0), { actions: [], warnings: [] }).filter((x) => x.level !== "ok")).toEqual([]);
  });
});
