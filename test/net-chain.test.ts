import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { retry } from "../src/net.js";
import { readAccount, readTtl } from "../src/chain.js";
import { FakeLedger, fastForward } from "./fake-ledger.js";
import { toStroops } from "../src/amount.js";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const httpErr = (status: number, data: unknown = {}) => Object.assign(new Error(`status ${status}`), { response: { status, data } });

describe("retry", () => {
  it("retries rate limits, gateway errors and a full tx queue, then returns the result", async () => {
    const errs = [httpErr(429), httpErr(503), new Error("TRY_AGAIN_LATER queue full"), new Error("fetch failed")];
    let n = 0;
    const r = await fastForward(retry(async () => { if (n < errs.length) throw errs[n++]; return "ok"; }, "t"));
    expect(r).toBe("ok");
    expect(n).toBe(4);
  });

  it("does not retry a real failure (a 400 with result codes)", async () => {
    let n = 0;
    await expect(fastForward(retry(async () => { n++; throw httpErr(400, { extras: { result_codes: { transaction: "tx_failed" } } }); }, "t"))).rejects.toThrow("status 400");
    expect(n).toBe(1);
  });

  it("gives up after the given number of tries with the label in the message", async () => {
    let n = 0;
    await expect(fastForward(retry(async () => { n++; throw httpErr(504); }, "getAccount", 3))).rejects.toThrow(/getAccount: gave up after 3 tries/);
    expect(n).toBe(3);
  });
});

describe("chain readers", () => {
  let fake: FakeLedger;
  beforeEach(() => { fake = new FakeLedger().install(); });

  it("readAccount pages through more than 200 offers and maps balances to asset keys", async () => {
    const me = Keypair.random().publicKey(), issuer = Keypair.random().publicKey();
    const usd = `USD:${issuer}`;
    fake.s.accounts.set(me, { seq: 1n, bal: new Map([["native", toStroops("100")], [usd, toStroops("5")]]) });
    for (let i = 0; i < 450; i++) fake.s.offers.set(String(i + 1), { id: String(i + 1), seller: me, selling: usd, buying: "native", amount: 1n, n: i + 1, d: 7 });
    const acct = (await fastForward(readAccount(me)))!;
    expect(acct.offers).toHaveLength(450);
    expect(new Set(acct.offers.map((o) => o.id)).size).toBe(450);
    expect(fake.calls["offers.next"]).toBe(2);
    expect(acct.balances).toEqual({ native: "100.0000000", [usd]: "5.0000000" });
    expect(acct.offers[449]).toMatchObject({ selling: usd, buying: "native", price_n: 450, price_d: 7 });
  });

  it("readAccount returns undefined for a missing account (the planner funds it)", async () => {
    expect(await fastForward(readAccount(Keypair.random().publicKey()))).toBeUndefined();
  });

  it("readTtl reports ledgers left, negative once archived, and omits contracts that do not exist", async () => {
    const live = StrKey.encodeContract(Buffer.alloc(32, 7)), old = StrKey.encodeContract(Buffer.alloc(32, 8)), none = StrKey.encodeContract(Buffer.alloc(32, 9));
    fake.s.contracts.set(live, { liveUntil: fake.ledger + 500, kind: "sac", state: {} });
    fake.s.contracts.set(old, { liveUntil: fake.ledger - 3, kind: "sac", state: {} });
    expect(await fastForward(readTtl([live, old, none]))).toEqual({ [live]: 500, [old]: -3 });
  });
});
