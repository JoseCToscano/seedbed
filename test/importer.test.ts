// `seedbed import` against real mainnet reads committed as fixtures (test/fixtures/mainnet-*.json).
import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync, mkdtempSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readMainnetMarket, scenarioFromSnapshot, resolveMainnetAsset, schemaRefFor, type Snapshot } from "../src/importer.js";
import { parseScenario } from "../src/scenario.js";
import { bookOffers } from "../src/book.js";
import { plan, resolve } from "../src/planner.js";
import { context, applyFor } from "../src/engine.js";
import { FakeLedger, fastForward } from "./fake-ledger.js";

const fixture = (f: string): Snapshot => JSON.parse(readFileSync(`test/fixtures/${f}.json`, "utf8"));
const eurc = fixture("mainnet-eurc-usdc"), xlm = fixture("mainnet-xlm-usdc");
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("scenarioFromSnapshot", () => {
  it("keeps the mainnet price levels exactly and converts bid amounts (quote units on Horizon) to base", () => {
    const { scenario, yaml, scale } = scenarioFromSnapshot(eurc, { name: "m", levels: 10 });
    const book = scenario.books[0];
    expect(scale).toBe(1); // the EURC/USDC top 10 fits 20k per side unscaled
    expect(book.offers!.asks.map((x) => x[0])).toEqual(eurc.order_book.asks.slice(0, 10).map((l) => Number(l.price)));
    expect(book.offers!.bids.map((x) => x[0])).toEqual(eurc.order_book.bids.slice(0, 10).map((l) => Number(l.price)));
    eurc.order_book.bids.slice(0, 10).forEach((l, i) => expect(book.offers!.bids[i][1]).toBeCloseTo(Number(l.amount) / Number(l.price), 6));
    expect(yaml).toContain(`at ledger ${eurc.ledger}, ${eurc.closed_at}`);
    // the written YAML parses back to the same scenario
    expect(parseScenario(yaml)).toEqual(scenario);
  });

  it("scales an XLM book to fit friendbot and keeps the depth profile", () => {
    const { scenario, scale } = scenarioFromSnapshot(xlm, { name: "x", levels: 10 });
    const o = scenario.books[0].offers!;
    expect(scale).toBeLessThan(1);
    const askSum = o.asks.reduce((t, x) => t + x[1], 0), bidSum = o.bids.reduce((t, x) => t + x[1], 0);
    expect(Math.max(askSum, bidSum)).toBeLessThanOrEqual(3000 + 1e-6);
    // profile: each level's share of its side is what it was on mainnet
    const main = xlm.order_book.asks.slice(0, 10).map((l) => Number(l.amount));
    const mainSum = main.reduce((t, x) => t + x, 0);
    o.asks.forEach(([, a], i) => expect(a / askSum).toBeCloseTo(main[i] / mainSum, 5));
    // AMM keeps the mainnet pool's reserve ratio
    const r = (k: string) => Number(xlm.pool!.reserves.find((x) => x.asset === k)!.amount);
    const [ax, ay] = scenario.amm[0].amounts.map(Number);
    expect(ay / ax).toBeCloseTo(r(xlm.quote) / r(xlm.base), 4);
    // and the plan stays inside friendbot's 10k XLM per wallet
    const keys = Object.fromEntries(scenario.accounts.map((a) => [a, Keypair.random().publicKey()]));
    const res = resolve(scenario, (a) => keys[a]);
    expect(plan(scenario, res, { accounts: {}, sacs: {}, soroswap: {} }).warnings).toEqual([]);
  });

  it("points the editor schema at the bundled file relative to wherever the YAML is written", () => {
    const schema = join(process.cwd(), "schema", "seedbed.schema.json");
    expect(schemaRefFor("my-market.yaml")).toBe("schema/seedbed.schema.json"); // repo root, as in the README
    expect(schemaRefFor("examples/x.yaml")).toBe("../schema/seedbed.schema.json");
    expect(schemaRefFor(join(tmpdir(), "app", "seedbed.yaml"), schema)).toMatch(/^(\.\.\/)+.*schema\/seedbed\.schema\.json$/);
    expect(readFileSync(schemaRefFor("examples/x.yaml").replace("../", ""), "utf8")).toContain("seedbed.yaml");
    const { yaml } = scenarioFromSnapshot(eurc, { name: "m", schema: schemaRefFor("my-market.yaml") });
    expect(yaml.split("\n")[0]).toBe("# yaml-language-server: $schema=schema/seedbed.schema.json");
  });

  it("refuses a book with an empty side, and explicit levels that cross", () => {
    expect(() => scenarioFromSnapshot({ ...eurc, order_book: { asks: eurc.order_book.asks, bids: [] } }, { name: "e" })).toThrow(/empty side/);
    expect(() => bookOffers({ spread_bps: 20, levels: 5, step_bps: 10, shape: "flat", offers: { asks: [[1.0, 1]], bids: [[1.1, 1]] } })).toThrow(/crosses itself/);
  });

  it("a book takes a curve or explicit levels, not both", () => {
    expect(() => parseScenario("version: 1\nname: b\naccounts: [m]\nbooks: [{ pair: XLM/XLM, maker: m, mid: 1, depth: 1, offers: { asks: [[2, 1]], bids: [[1, 1]] } }]\n")).toThrow(/either mid \+ depth/);
  });
});

describe("readMainnetMarket", () => {
  it("only sends GETs to mainnet Horizon and stamps the ledger it read", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      const body = url.endsWith("/") ? { history_latest_ledger: 42, history_latest_ledger_closed_at: "2026-12-31T00:00:00Z" }
        : url.includes("order_book") ? { bids: eurc.order_book.bids, asks: eurc.order_book.asks } : { _embedded: { records: [] } };
      return new Response(JSON.stringify(body));
    });
    const s = await readMainnetMarket(resolveMainnetAsset("EURC"), resolveMainnetAsset("USDC"), 5, "https://horizon.stellar.org");
    expect(calls.every((c) => c.startsWith("GET https://horizon.stellar.org/"))).toBe(true);
    expect(calls).toHaveLength(3);
    expect(s).toMatchObject({ ledger: 42, pool: null });
    expect(() => resolveMainnetAsset("FOO")).toThrow(/CODE:ISSUER/);
  });
});

describe("apply an imported market (fake ledger)", () => {
  it("places every mainnet level at its price on testnet; a second apply changes nothing", async () => {
    vi.useFakeTimers();
    const fake = new FakeLedger().install();
    const { scenario } = scenarioFromSnapshot(eurc, { name: "imported", levels: 10 });
    const ctx = context(scenario, mkdtempSync(join(tmpdir(), "sb-imp-")));
    const first = await fastForward(applyFor(ctx, null));
    expect(first.remaining).toEqual([]);
    const { EURC } = ctx.resolved.assets;
    const placed = fake.offersOf(ctx.resolved.accounts.maker);
    const asks = placed.filter((o) => o.selling === EURC).map((o) => o.n / o.d).sort();
    const bids = placed.filter((o) => o.selling !== EURC).map((o) => o.d / o.n).sort();
    const want = scenario.books[0].offers!;
    want.asks.map((x) => x[0]).sort().forEach((p, i) => expect(asks[i]).toBeCloseTo(p, 7));
    want.bids.map((x) => x[0]).sort().forEach((p, i) => expect(bids[i]).toBeCloseTo(p, 7));
    expect((await fastForward(applyFor(ctx, null))).applied).toEqual([]);
  });
});
