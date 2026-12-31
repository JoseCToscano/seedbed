// End-to-end apply/destroy against FakeLedger: real planner, executor, chain readers and net code; only the wire is fake.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeLedger, fastForward, SAC_INITIAL_TTL } from "./fake-ledger.js";
import { context, applyFor, destroyFor, type Ctx } from "../src/engine.js";
import { loadScenario, parseScenario, type Scenario } from "../src/scenario.js";
import { toStroops } from "../src/amount.js";
import { LEDGERS_PER_DAY } from "../src/planner.js";
import { sacAddress } from "../src/chain.js";

let fake: FakeLedger;
const ctxFor = (s: Scenario): Ctx => context(s, mkdtempSync(join(tmpdir(), "sb-fake-")));
const apply = (ctx: Ctx) => fastForward(applyFor(ctx, null));

beforeEach(() => { vi.useFakeTimers(); fake = new FakeLedger().install(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each(["examples/stablecoin-fx.yaml", "examples/agent-payments.yaml"])("%s on a fresh ledger", (file) => {
  it("converges in one apply; the second apply sends nothing", async () => {
    const ctx = ctxFor(loadScenario(file));
    const first = await apply(ctx);
    expect(first.remaining).toEqual([]);
    expect(first.applied.length).toBeGreaterThan(5);

    const sent = fake.accepted.length;
    const calls = { ...fake.calls };
    const second = await apply(ctx);
    expect(second.applied).toEqual([]);
    expect(second.txs).toEqual([]);
    expect(fake.accepted.length).toBe(sent);
    expect(fake.calls.friendbot).toBe(calls.friendbot);
    expect(fake.calls.submitClassic).toBe(calls.submitClassic);
  });
});

describe("what the stablecoin-fx apply puts on the ledger", () => {
  it("book, AMM, SACs, Soroswap reserves and TTLs match the YAML", async () => {
    const ctx = ctxFor(loadScenario("examples/stablecoin-fx.yaml"));
    await apply(ctx);
    const { accounts: a, assets } = ctx.resolved;
    // 5 levels per side, all from the maker; asks sell EURC, bids (shown as sell offers) sell USDC
    const offers = fake.offersOf(a.maker);
    expect(offers.filter((o) => o.selling === assets.EURC)).toHaveLength(5);
    expect(offers.filter((o) => o.selling === assets.USDC)).toHaveLength(5);
    const askEurc = offers.filter((o) => o.selling === assets.EURC).reduce((s, o) => s + o.amount, 0n);
    expect(askEurc).toBe(toStroops("10000"));
    const bestAsk = Math.min(...offers.filter((o) => o.selling === assets.EURC).map((o) => o.n / o.d));
    const bestBid = Math.max(...offers.filter((o) => o.selling === assets.USDC).map((o) => o.d / o.n));
    expect(bestAsk).toBeCloseTo(1.08 * 1.001, 6);
    expect(bestBid).toBeCloseTo(1.08 * 0.999, 6);
    // trader got exactly the distribution, once
    expect(fake.balance(a.trader, assets.USDC)).toBe(toStroops("5000"));
    expect(fake.balance(a.trader, assets.EURC)).toBe(toStroops("5000"));
    // classic AMM and Soroswap pair hold the declared amounts
    const pool = [...fake.s.pools.values()][0];
    expect([pool.ra, pool.rb].sort()).toEqual([toStroops("2000"), toStroops("240")].sort());
    const pair = [...fake.s.contracts.values()].find((c) => c.kind === "pair")!;
    expect(Object.values((pair.state as any).reserves).sort()).toEqual([toStroops("5000"), toStroops("5400")].sort());
    // every contract seedbed manages is alive for at least keep_alive_days (30)
    const managed = [...fake.s.contracts.values()].filter((c) => c.kind !== "wasm");
    expect(managed).toHaveLength(3); // 2 SACs + 1 pair
    for (const c of managed) expect(c.liveUntil - fake.ledger).toBeGreaterThanOrEqual(30 * LEDGERS_PER_DAY);
  });

  it("puts many changes in few transactions: classic ops batched, one soroban tx per contract call", async () => {
    await apply(ctxFor(loadScenario("examples/stablecoin-fx.yaml")));
    const classic = fake.accepted.filter((t) => t.kind === "classic");
    const soroban = fake.accepted.filter((t) => t.kind === "soroban").map((t) => t.tx.operations[0].type);
    expect(classic).toHaveLength(1); // trustlines, mints, AMM, 10 offers: one tx signed by issuer, maker and trader
    expect(classic[0].tx.operations.length).toBeGreaterThan(15);
    expect(classic[0].tx.signatures).toHaveLength(3);
    // 2 SAC deploys + add_liquidity, then one batched TTL extension for all three contracts
    expect(soroban).toEqual(["invokeHostFunction", "invokeHostFunction", "invokeHostFunction", "extendFootprintTtl"]);
    const ext: any = (fake.accepted.at(-1)!.tx.toEnvelope() as any).v1.tx.ext;
    expect(ext.sorobanData.resources.footprint.readOnly).toHaveLength(3);
  });
});

describe("network faults", () => {
  const sc = parseScenario(`
version: 1
name: faults
accounts: [issuer, maker, trader]
assets:
  USDC: { issuer: issuer, sac: true, distribute: { trader: 750 } }
books:
  - { pair: XLM/USDC, maker: maker, mid: 0.12, levels: 2, depth: 1000 }
`);

  it("RPC reports a new SAC's TTL late: later passes still settle within the same apply", async () => {
    fake.faults.ttlLagReads = 2;
    const r = await apply(ctxFor(sc));
    expect(r.remaining).toEqual([]);
    const sac = [...fake.s.contracts.values()].find((c) => c.kind === "sac")!;
    expect(sac.liveUntil - fake.ledger).toBeGreaterThan(SAC_INITIAL_TTL);
  });

  it("a classic submit that lands but times out is never resubmitted (bad_seq -> landed check)", async () => {
    const ctx = ctxFor(sc);
    fake.faults.classicTimeoutOnce = true;
    const r = await apply(ctx);
    expect(r.remaining).toEqual([]);
    expect(fake.accepted.filter((t) => t.kind === "classic")).toHaveLength(1);
    expect(fake.calls.submitClassic).toBe(2); // the retry after the 504 got tx_bad_seq
    expect(fake.balance(ctx.resolved.accounts.trader, ctx.resolved.assets.USDC)).toBe(toStroops("750")); // minted once
    expect(r.txs.filter((t) => t.kind === "classic")).toHaveLength(1);
  });

  it("a stale sequence from a lagging node is rebuilt and submitted once", async () => {
    const ctx = ctxFor(sc);
    fake.faults.staleSeqOnce = true;
    const r = await apply(ctx);
    expect(r.remaining).toEqual([]);
    expect(fake.accepted.filter((t) => t.kind === "classic")).toHaveLength(1);
  });

  it("a soroban send that lands but errors is not repeated: the SAC is deployed once", async () => {
    const ctx = ctxFor(sc);
    fake.faults.sorobanTimeoutOnce = true;
    const r = await apply(ctx);
    expect(r.remaining).toEqual([]);
    const deploys = fake.accepted.filter((t) => t.kind === "soroban" && (t.tx.operations[0] as any).func?.type === "hostFunctionTypeCreateContract");
    expect(deploys).toHaveLength(1);
    expect(r.txs.filter((t) => t.summary[0]?.includes("deploy SAC"))).toHaveLength(1);
  });

  it("a soroban tx that fails on-chain (no effect) is re-simulated and sent again", async () => {
    const ctx = ctxFor(sc);
    fake.faults.sorobanFailOnce = true;
    const r = await apply(ctx);
    expect(r.remaining).toEqual([]);
    expect(fake.lastFailure).toBe("resource limit exceeded");
    expect(r.txs.filter((t) => t.summary[0]?.includes("deploy SAC"))).toHaveLength(1);
  });

  it("friendbot rate limits are retried", async () => {
    fake.faults.friendbot429 = 2;
    const r = await apply(ctxFor(sc));
    expect(r.remaining).toEqual([]);
  });
});

describe("fees", () => {
  const sc = parseScenario(`
version: 1
name: fees
accounts: [issuer, maker, trader]
assets:
  USDC: { issuer: issuer, sac: true, distribute: { trader: 750 } }
books:
  - { pair: XLM/USDC, maker: maker, mid: 0.12, levels: 2, depth: 1000 }
`);
  let err: string;
  beforeEach(() => { err = ""; vi.spyOn(process.stderr, "write").mockImplementation((c: any) => { err += String(c); return true; }); });
  afterEach(() => { delete process.env.SEEDBED_MAX_FEE; });
  const perOp = (k: "classic" | "soroban") => fake.accepted.filter((t) => t.kind === k).map((t) => Number(t.tx.fee) / t.tx.operations.length);

  it("bids 2x the network's p99 inclusion fee under surge pricing, and says so", async () => {
    fake.feeStats.classic = 40_000;
    fake.faults.minInclusionFee = 50_000;
    const r = await apply(ctxFor(sc));
    expect(r.remaining).toEqual([]);
    expect(perOp("classic")).toEqual([80_000]);
    expect(fake.calls.submitClassic).toBe(1);
    expect(err).toMatch(/surge pricing: classic p99 inclusion fee 40000 stroops; bidding 80000 per op/);
  });

  it("without surge it keeps the default bids (10,000 per classic op, 1,000,000 per soroban tx)", async () => {
    const r = await apply(ctxFor(sc));
    expect(r.remaining).toEqual([]);
    expect(perOp("classic")).toEqual([10_000]);
    expect(Math.min(...perOp("soroban"))).toBeGreaterThanOrEqual(1_000_000);
    expect(err).not.toMatch(/surge|insufficient/);
  });

  it("a classic tx rejected with tx_insufficient_fee is retried once at 10x, printed to stderr", async () => {
    fake.faults.minInclusionFee = 50_000; // fee stats lag: they still say 100
    const r = await apply(ctxFor(sc));
    expect(r.remaining).toEqual([]);
    expect(fake.calls.submitClassic).toBe(2);
    expect(perOp("classic")).toEqual([100_000]);
    expect(err).toMatch(/classic tx rejected: tx_insufficient_fee at 10000 stroops per op; retrying once at 100000/);
  });

  it("a soroban tx rejected with txInsufficientFee is retried once at 10x", async () => {
    fake.faults.minInclusionFee = 5_000_000;
    fake.feeStats.classic = 5_000_000; // let the classic tx through on its first bid
    const r = await apply(ctxFor(sc));
    expect(r.remaining).toEqual([]);
    expect(Math.min(...perOp("soroban"))).toBeGreaterThanOrEqual(10_000_000);
    expect(err).toMatch(/soroban tx rejected: tx_insufficient_fee at 1000000 stroops per op; retrying once at 10000000/);
  });

  it("never bids above SEEDBED_MAX_FEE: fails with the reason instead of looping", async () => {
    process.env.SEEDBED_MAX_FEE = "20000";
    fake.faults.minInclusionFee = 50_000;
    await expect(apply(ctxFor(sc))).rejects.toThrow(/tx_insufficient_fee/);
    expect(fake.calls.submitClassic).toBe(2); // 10,000 then the capped 20,000
    expect(err).toMatch(/retrying once at 20000 \(capped by SEEDBED_MAX_FEE\)/);
  });

  it("transient retries are printed, so a run shows it retried", async () => {
    fake.faults.friendbot429 = 2;
    const r = await apply(ctxFor(sc));
    expect(r.remaining).toEqual([]);
    expect(err).toMatch(/retrying friendbot \(1\/6\): .*429/);
    expect(err).toMatch(/retrying friendbot \(2\/6\)/);
  });
});

describe("batching limits", () => {
  it("25 wallets: every tx has <= 100 ops and <= 20 signatures, all signed by each op source", async () => {
    const names = Array.from({ length: 25 }, (_, i) => `w${i}`);
    const sc = parseScenario(`version: 1\nname: crowd\naccounts: [issuer, ${names.join(", ")}]\nassets:\n  USDC: { issuer: issuer, distribute: { ${names.map((n) => `${n}: 10`).join(", ")} } }\n`);
    const ctx = ctxFor(sc);
    const r = await apply(ctx);
    expect(r.remaining).toEqual([]);
    const classic = fake.accepted.filter((t) => t.kind === "classic");
    expect(classic.length).toBeGreaterThan(1); // 26 signers do not fit in one envelope
    for (const t of classic) { expect(t.tx.operations.length).toBeLessThanOrEqual(100); expect(t.tx.signatures.length).toBeLessThanOrEqual(20); }
    for (const n of names) expect(fake.balance(ctx.resolved.accounts[n], ctx.resolved.assets.USDC)).toBe(toStroops("10"));
  });
});

describe("drift, destroy and reset", () => {
  const file = "examples/stablecoin-fx.yaml";

  it("a taker fills an ask: the next apply re-places only that level and tops the maker up", async () => {
    const ctx = ctxFor(loadScenario(file));
    await apply(ctx);
    const { maker } = ctx.resolved.accounts;
    const ask = fake.offersOf(maker).find((o) => o.selling === ctx.resolved.assets.EURC)!;
    // simulate a taker: the offer is gone and the maker's EURC went with it
    fake.s.offers.delete(ask.id);
    const acct = fake.acct(maker);
    acct.bal.set(ask.selling, acct.bal.get(ask.selling)! - ask.amount);
    const r = await apply(ctx);
    expect(r.applied.filter((l) => l.startsWith("+ ask"))).toHaveLength(1);
    expect(r.applied.filter((l) => l.startsWith("+ bid") || l.startsWith("- offer"))).toHaveLength(0);
    expect(r.applied.some((l) => l.startsWith("+ mint") && l.includes("EURC to maker"))).toBe(true);
    expect(fake.offersOf(maker)).toHaveLength(10);
  });

  it("destroy empties every wallet into the first; after a full reset (contracts gone too) apply rebuilds wallets and SACs at the same addresses", async () => {
    const ctx = ctxFor(loadScenario(file));
    await apply(ctx);
    const before = { ...ctx.resolved.accounts };
    const r0lock = (c: Ctx) => Object.fromEntries(Object.keys(c.scenario.assets).map((k) => [k, sacAddress(c.resolved.assets[k])]));
    const txs = await fastForward(destroyFor(ctx));
    expect(txs.length).toBeGreaterThan(0);
    expect([...fake.s.accounts.keys()]).toEqual([before.issuer]); // maker and trader merged into issuer
    expect(fake.s.offers.size).toBe(0);
    const merges = fake.accepted.flatMap((t) => t.tx.operations).filter((o) => o.type === "accountMerge");
    expect(merges).toHaveLength(2);

    const sacsBefore = r0lock(ctx);
    fake.reset(); // a real reset: accounts AND contracts are gone
    expect(fake.s.contracts.size).toBe(2); // only the Soroswap factory and router, which the network redeploys
    const r = await apply(ctx);
    expect(r.remaining).toEqual([]);
    expect(r.lock.accounts).toEqual(before);
    // SACs were redeployed at the same addresses
    expect(Object.fromEntries(Object.entries(r.lock.assets).map(([c, a]) => [c, a.sac]))).toEqual(sacsBefore);
    for (const sac of Object.values(sacsBefore)) expect(fake.s.contracts.get(sac!)?.kind).toBe("sac");
    for (const addr of Object.values(before)) expect(fake.s.accounts.has(addr)).toBe(true);
    expect((await apply(ctx)).applied).toEqual([]);
  });
});
