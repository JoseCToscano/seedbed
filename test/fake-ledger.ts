// An in-memory Stellar testnet behind the exact Horizon/RPC/friendbot calls seedbed makes. It decodes the real signed
// transactions seedbed builds and applies them with core's rules that matter here: sequence numbers, every op source
// must sign, <= 100 ops and <= 20 signatures, trustlines before payments, selling liabilities <= balance, offer ids,
// pool shares, SAC/contract creation, TTLs. Nothing in src/ is mocked except the network wire.
import { vi } from "vitest";
import {
  Account, Address, Asset, Keypair, LiquidityPoolAsset, Networks, SorobanDataBuilder, StrKey, Transaction, getLiquidityPoolId,
  hash, nativeToScVal, scValToNative, xdr, rpc,
} from "@stellar/stellar-sdk";
import { horizon, soroban } from "../src/net.js";
import { SOROSWAP_TESTNET } from "../src/chain.js";
import { fromStroops, toStroops } from "../src/amount.js";

type Key = string; // "native" | "CODE:ISSUER" | "pool:<hex>"
interface Offer { id: string; seller: string; selling: Key; buying: Key; amount: bigint; n: number; d: number }
interface Acct { seq: bigint; bal: Map<Key, bigint> }
interface Contract { liveUntil: number; kind: "sac" | "pair" | "wasm"; asset?: Key; wasm?: string; state: Record<string, unknown> }
interface State {
  accounts: Map<string, Acct>; offers: Map<string, Offer>; pools: Map<string, { a: Key; b: Key; ra: bigint; rb: bigint; shares: bigint }>;
  contracts: Map<string, Contract>; nextOffer: number;
}
type Handler = (c: Contract, method: string, args: unknown[], ctx: { source: string; send: boolean; self: string }) => xdr.ScVal;

const PASS = Networks.TESTNET;
export const SAC_INITIAL_TTL = 120_960; // ~7 days of 5 s ledgers
const keyOf = (a: Asset): Key => (a.isNative() ? "native" : `${a.getCode()}:${a.getIssuer()}`);
const issuerOf = (k: Key) => (k === "native" || k.startsWith("pool:") ? undefined : k.split(":")[1]);
const sqrt = (v: bigint) => { if (v < 2n) return v; let x = v, y = (x + 1n) / 2n; while (y < x) { x = y; y = (x + v / x) / 2n; } return x; };
const horizonError = (status: number, data: unknown) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });
const txFailed = (codes: Record<string, unknown>) => horizonError(400, { extras: { result_codes: codes } });
const contractOf = (k: any) => Address.fromScAddress(k.contractData.contract).toString();
// stellar-sdk 17 XDR: plain readonly properties and string `type` discriminants
const sorobanDataOf = (tx: Transaction): any => { const ext: any = (tx.toEnvelope() as any).v1.tx.ext; return ext.type === "sorobanData" ? ext.sorobanData : undefined; };

export class FakeLedger {
  ledger = 1_000;
  s: State = { accounts: new Map(), offers: new Map(), pools: new Map(), contracts: new Map(), nextOffer: 1 };
  /** every transaction core accepted, in order */
  accepted: { kind: "classic" | "soroban"; tx: Transaction }[] = [];
  results = new Map<string, { status: "SUCCESS" | "FAILED"; returnValue?: xdr.ScVal }>();
  handlers: Record<string, Handler> = {};
  faults = {
    /** the next classic submit lands but the client sees a 504 */
    classicTimeoutOnce: false,
    /** the next soroban send lands but the client sees a network error */
    sorobanTimeoutOnce: false,
    /** the next getAccount comes from a node one ledger behind (stale sequence) */
    staleSeqOnce: false,
    /** getLedgerEntries hides a contract for this many reads after it is created (RPC lag) */
    ttlLagReads: 0,
    /** the next soroban tx fails on-chain (e.g. resources simulated on a lagging node), with no effect */
    sorobanFailOnce: false,
    /** friendbot answers 429 this many times first */
    friendbot429: 0,
    /** surge pricing: txs whose inclusion fee per op is below this are rejected with tx_insufficient_fee (no seq consumed) */
    minInclusionFee: 0,
  };
  /** what getFeeStats reports as the p99 inclusion fee per op (it can lag the real surge) */
  feeStats = { classic: 100, soroban: 100 };
  private hidden = new Map<string, number>();
  calls: Record<string, number> = {};
  /** why the last soroban tx failed on-chain (for test diagnostics) */
  lastFailure = "";

  constructor() { this.installSoroswap(); }

  // ---------- state helpers ----------
  acct(a: string) { const x = this.s.accounts.get(a); if (!x) throw new Error(`no account ${a}`); return x; }
  balance(a: string, k: Key) { return this.s.accounts.get(a)?.bal.get(k); }
  offersOf(a: string) { return [...this.s.offers.values()].filter((o) => o.seller === a); }
  /** testnet reset: everything is gone */
  reset() { this.s = { accounts: new Map(), offers: new Map(), pools: new Map(), contracts: new Map(), nextOffer: 1 }; this.ledger = 10; this.installSoroswap(); }
  close(n = 1) { this.ledger += n; }
  private installSoroswap() {
    for (const c of [SOROSWAP_TESTNET.factory, SOROSWAP_TESTNET.router]) this.s.contracts.set(c, { liveUntil: 10_000_000, kind: "wasm", wasm: c, state: {} });
  }
  private createContract(id: string, c: Omit<Contract, "liveUntil">) {
    if (this.s.contracts.has(id)) throw new Error("HostError: Error(Storage, ExistingValue) contract already exists");
    this.s.contracts.set(id, { ...c, liveUntil: this.ledger + SAC_INITIAL_TTL });
    if (this.faults.ttlLagReads) this.hidden.set(id, this.faults.ttlLagReads);
  }

  // ---------- classic ----------
  private signedBy(tx: Transaction, pk: string) {
    const kp = Keypair.fromPublicKey(pk), h = tx.hash();
    return tx.signatures.some((s: any) => kp.verify(h, Buffer.from(s.signature.value)));
  }

  private checkEnvelope(tx: Transaction, st: State) {
    if (Number(tx.fee) / tx.operations.length < this.faults.minInclusionFee) throw txFailed({ transaction: "tx_insufficient_fee" });
    if (tx.operations.length > 100) throw txFailed({ transaction: "tx_too_many_operations" });
    if (tx.signatures.length > 20) throw txFailed({ transaction: "tx_bad_auth_extra" });
    const src = st.accounts.get(tx.source);
    if (!src) throw txFailed({ transaction: "tx_no_source_account" });
    if (BigInt(tx.sequence) !== src.seq + 1n) throw txFailed({ transaction: "tx_bad_seq" });
    const signers = new Set([tx.source, ...tx.operations.map((o) => o.source ?? tx.source)]);
    for (const s of signers) if (!this.signedBy(tx, s)) throw txFailed({ transaction: "tx_bad_auth" });
  }

  private applyClassic(tx: Transaction) {
    const st: State = structuredClone(this.s);
    this.checkEnvelope(tx, st);
    const codes: string[] = [];
    const fail = (c: string) => {
      codes.push(c);
      this.s.accounts.get(tx.source)!.seq = BigInt(tx.sequence); // a failed tx still consumes its sequence number
      throw txFailed({ transaction: "tx_failed", operations: [...codes] });
    };
    const get = (a: string) => st.accounts.get(a) ?? fail("op_no_account")!;
    const credit = (a: string, k: Key, v: bigint) => {
      if (issuerOf(k) === a) return; // issuers absorb their own asset
      const acct = get(a);
      if (!acct.bal.has(k)) fail("op_no_trust");
      acct.bal.set(k, acct.bal.get(k)! + v);
    };
    const debit = (a: string, k: Key, v: bigint) => {
      if (issuerOf(k) === a) return; // issuers mint
      const acct = get(a), have = acct.bal.get(k);
      if (have === undefined) fail("op_src_no_trust");
      if (have! - this.liabilities(st, a, k) < v) fail("op_underfunded");
      acct.bal.set(k, have! - v);
    };
    tx.operations.forEach((op: any, i) => {
      const source: string = op.source ?? tx.source;
      const acct = get(source);
      switch (op.type) {
        case "changeTrust": {
          const k = op.line instanceof LiquidityPoolAsset
            ? `pool:${Buffer.from(getLiquidityPoolId("constant_product", op.line.getLiquidityPoolParameters())).toString("hex")}`
            : keyOf(op.line);
          if (k.startsWith("pool:")) {
            const id = k.slice(5);
            if (!st.pools.has(id)) st.pools.set(id, { a: keyOf(op.line.assetA), b: keyOf(op.line.assetB), ra: 0n, rb: 0n, shares: 0n });
            const p = st.pools.get(id)!;
            for (const x of [p.a, p.b]) if (x !== "native" && !acct.bal.has(x)) fail("op_trust_line_missing");
          }
          if (Number(op.limit) === 0) {
            if (!acct.bal.has(k)) fail("op_invalid_limit");
            if (acct.bal.get(k)! !== 0n) fail("op_invalid_limit");
            if ([...st.offers.values()].some((o) => o.seller === source && (o.selling === k || o.buying === k))) fail("op_cannot_delete");
            acct.bal.delete(k);
          } else if (!acct.bal.has(k)) acct.bal.set(k, 0n);
          break;
        }
        case "payment": {
          const k = keyOf(op.asset), v = toStroops(op.amount);
          debit(source, k, v);
          credit(op.destination, k, v);
          break;
        }
        case "manageSellOffer":
        case "manageBuyOffer": {
          const body: any = (tx.toEnvelope() as any).v1.tx.operations[i].body;
          const id = String(op.offerId ?? "0");
          const pr = (body.manageSellOfferOp ?? body.manageBuyOfferOp).price;
          const [n, d] = [Number(pr.n), Number(pr.d)];
          const amount = op.type === "manageSellOffer" ? toStroops(op.amount) : toStroops(op.buyAmount);
          if (id !== "0") {
            const cur = st.offers.get(id);
            if (!cur || cur.seller !== source) fail("op_not_found");
            st.offers.delete(id);
            if (amount === 0n) break;
          }
          if (amount === 0n) fail("op_not_found");
          const selling = keyOf(op.selling), buying = keyOf(op.buying);
          for (const k of [selling, buying]) if (k !== "native" && issuerOf(k) !== source && !acct.bal.has(k)) fail(k === selling ? "op_sell_no_trust" : "op_buy_no_trust");
          // Horizon shows buy offers as sell offers: amount in the selling asset, price inverted
          const offer: Offer = op.type === "manageSellOffer"
            ? { id: "", seller: source, selling, buying, amount, n, d }
            : { id: "", seller: source, selling, buying, amount: (amount * BigInt(n)) / BigInt(d), n: d, d: n };
          if (selling !== "native" && issuerOf(selling) !== source && acct.bal.get(selling)! - this.liabilities(st, source, selling) < offer.amount) fail("op_underfunded");
          offer.id = String(id !== "0" ? id : st.nextOffer++);
          st.offers.set(offer.id, offer);
          break;
        }
        case "liquidityPoolDeposit": {
          const p = st.pools.get(op.liquidityPoolId) ?? fail("op_no_trust")!;
          if (!acct.bal.has(`pool:${op.liquidityPoolId}`)) fail("op_no_trust");
          const a = toStroops(op.maxAmountA), b = toStroops(op.maxAmountB);
          if (p.shares !== 0n) fail("fake: only first deposits are modelled");
          debit(source, p.a, a); debit(source, p.b, b);
          const sh = sqrt(a * b);
          Object.assign(p, { ra: a, rb: b, shares: sh });
          acct.bal.set(`pool:${op.liquidityPoolId}`, sh);
          break;
        }
        case "liquidityPoolWithdraw": {
          const p = st.pools.get(op.liquidityPoolId) ?? fail("op_no_trust")!;
          const sh = toStroops(op.amount);
          if ((acct.bal.get(`pool:${op.liquidityPoolId}`) ?? 0n) < sh) fail("op_underfunded");
          const a = (p.ra * sh) / p.shares, b = (p.rb * sh) / p.shares;
          Object.assign(p, { ra: p.ra - a, rb: p.rb - b, shares: p.shares - sh });
          acct.bal.set(`pool:${op.liquidityPoolId}`, acct.bal.get(`pool:${op.liquidityPoolId}`)! - sh);
          credit(source, p.a, a); credit(source, p.b, b);
          break;
        }
        case "accountMerge": {
          if ([...acct.bal.keys()].some((k) => k !== "native")) fail("op_has_sub_entries");
          if ([...st.offers.values()].some((o) => o.seller === source)) fail("op_has_sub_entries");
          get(op.destination).bal.set("native", get(op.destination).bal.get("native")! + acct.bal.get("native")!);
          st.accounts.delete(source);
          break;
        }
        default: fail(`fake: unsupported op ${op.type}`);
      }
      codes.push("op_success");
    });
    st.accounts.get(tx.source) && (st.accounts.get(tx.source)!.seq = BigInt(tx.sequence));
    this.s = st;
  }

  private liabilities(st: State, a: string, k: Key) {
    let v = 0n;
    for (const o of st.offers.values()) if (o.seller === a && o.selling === k) v += o.amount;
    return v;
  }

  // ---------- soroban ----------
  private invoke(tx: Transaction, send: boolean): xdr.ScVal {
    const op: any = tx.operations[0];
    if (op.type === "extendFootprintTtl" || op.type === "restoreFootprint") {
      const fp = sorobanDataOf(tx)?.resources.footprint;
      if (send) {
        if (op.type === "restoreFootprint") for (const k of fp!.readWrite) { const c = this.s.contracts.get(contractOf(k)); if (c && c.liveUntil < this.ledger) c.liveUntil = this.ledger + 4095; }
        else for (const k of fp!.readOnly) {
          const c = this.s.contracts.get(contractOf(k));
          if (!c) throw new Error("extend: entry does not exist");
          if (c.liveUntil < this.ledger) throw new Error("extend: entry is archived, restore it first");
          c.liveUntil = Math.max(c.liveUntil, this.ledger + op.extendTo);
        }
      }
      return xdr.ScVal.scvVoid();
    }
    const fn: any = op.func;
    switch (fn.type) {
      case "hostFunctionTypeCreateContract":
      case "hostFunctionTypeCreateContractV2": {
        const args = fn.value;
        const pre = args.contractIdPreimage;
        const id = StrKey.encodeContract(Buffer.from(hash(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
          networkId: Buffer.from(hash(Buffer.from(PASS))), contractIdPreimage: pre,
        })).toXDR())));
        if (this.s.contracts.has(id)) throw new Error("HostError: Error(Storage, ExistingValue) contract already exists");
        if (send) {
          if (pre.type === "contractIdPreimageFromAsset") this.createContract(id, { kind: "sac", asset: keyOf(Asset.fromOperation(pre.fromAsset)), state: {} });
          else {
            const wasm = Buffer.from(args.executable.wasmHash.value ?? args.executable.wasmHash).toString("hex");
            const ctor = (args.constructorArgs ?? []).map((v: xdr.ScVal) => scValToNative(v));
            this.createContract(id, { kind: "wasm", wasm, state: { ctor } });
          }
        }
        return new Address(id).toScVal();
      }
      case "hostFunctionTypeInvokeContract": {
        const ic = fn.value;
        const self = Address.fromScAddress(ic.contractAddress).toString();
        const c = this.s.contracts.get(self);
        if (!c) throw new Error(`HostError: contract ${self} missing`);
        if (c.liveUntil < this.ledger) throw new Error(`HostError: contract ${self} is archived`);
        const h = this.handlers[c.wasm ?? c.kind];
        if (!h) throw new Error(`fake: no handler for ${c.wasm ?? c.kind}`);
        return h(c, ic.functionName.toString(), ic.args.map((a: xdr.ScVal) => scValToNative(a)), { source: tx.source, send, self });
      }
      default: throw new Error(`fake: unsupported host function ${fn.type}`);
    }
  }

  private installSoroswapHandlers() {
    const pairs = () => (this.s.contracts.get(SOROSWAP_TESTNET.factory)!.state.pairs ??= {}) as Record<string, string>;
    const sacKey = (sac: string) => { const c = this.s.contracts.get(sac); if (c?.kind !== "sac") throw new Error(`not a SAC: ${sac}`); return c.asset!; };
    this.handlers[SOROSWAP_TESTNET.factory] = (_c, m, args) => {
      if (m !== "get_pair") throw new Error(`fake factory: ${m}`);
      const p = pairs()[[String(args[0]), String(args[1])].sort().join("|")];
      if (!p) throw new Error("HostError: Error(Contract, #201) pair does not exist");
      return new Address(p).toScVal();
    };
    this.handlers[SOROSWAP_TESTNET.router] = (_c, m, args, { source, send }) => {
      if (m !== "add_liquidity") throw new Error(`fake router: ${m}`);
      const [a, b, amtA, amtB, , , to] = args as [string, string, bigint, bigint, bigint, bigint, string];
      if (to !== source) throw new Error("HostError: Error(Auth, InvalidAction) `to` did not authorize");
      const ka = sacKey(a), kb = sacKey(b);
      for (const [k, v] of [[ka, amtA], [kb, amtB]] as const) if ((this.balance(to, k) ?? -1n) < v) throw new Error("HostError: balance is not sufficient to spend");
      if (send) {
        const key = [a, b].sort().join("|");
        let pair = pairs()[key];
        if (!pair) {
          pair = StrKey.encodeContract(Buffer.from(hash(Buffer.from(key))));
          this.createContract(pair, { kind: "pair", state: { tokens: [a, b].sort(), reserves: { [a]: 0n, [b]: 0n } } });
          pairs()[key] = pair;
        }
        const st = this.s.contracts.get(pair)!.state as { reserves: Record<string, bigint> };
        st.reserves[a] += amtA; st.reserves[b] += amtB;
        const acct = this.acct(to);
        acct.bal.set(ka, acct.bal.get(ka)! - amtA); acct.bal.set(kb, acct.bal.get(kb)! - amtB);
      }
      return xdr.ScVal.scvVec([nativeToScVal(amtA, { type: "i128" }), nativeToScVal(amtB, { type: "i128" }), nativeToScVal(0n, { type: "i128" })]);
    };
    this.handlers.pair = (c, m) => {
      if (m !== "get_reserves") throw new Error(`fake pair: ${m}`);
      const st = c.state as { tokens: string[]; reserves: Record<string, bigint> };
      return xdr.ScVal.scvVec(st.tokens.map((t) => nativeToScVal(st.reserves[t], { type: "i128" })));
    };
  }

  // ---------- the wire ----------
  install() {
    this.installSoroswapHandlers();
    const count = (k: string) => { this.calls[k] = (this.calls[k] ?? 0) + 1; };
    vi.stubGlobal("fetch", async (url: string) => {
      count("friendbot");
      if (this.faults.friendbot429 > 0) { this.faults.friendbot429--; return new Response("rate limited", { status: 429 }); }
      const addr = new URL(url).searchParams.get("addr")!;
      if (this.s.accounts.has(addr)) return new Response(JSON.stringify({ detail: "createAccountAlreadyExist" }), { status: 400 });
      this.s.accounts.set(addr, { seq: BigInt(this.ledger) << 32n, bal: new Map([["native", toStroops("10000")]]) });
      return new Response("{}", { status: 200 });
    });

    vi.spyOn(horizon, "loadAccount").mockImplementation(async (addr: string) => {
      count("loadAccount");
      const a = this.s.accounts.get(addr);
      if (!a) throw horizonError(404, { status: 404 });
      const balances = [...a.bal].map(([k, v]) => k === "native" ? { asset_type: "native", balance: fromStroops(v) }
        : k.startsWith("pool:") ? { asset_type: "liquidity_pool_shares", liquidity_pool_id: k.slice(5), balance: fromStroops(v) }
        : { asset_type: k.split(":")[0].length <= 4 ? "credit_alphanum4" : "credit_alphanum12", asset_code: k.split(":")[0], asset_issuer: k.split(":")[1], balance: fromStroops(v) });
      return { balances } as any;
    });

    const assetJson = (k: Key) => k === "native" ? { asset_type: "native" } : { asset_type: k.split(":")[0].length <= 4 ? "credit_alphanum4" : "credit_alphanum12", asset_code: k.split(":")[0], asset_issuer: k.split(":")[1] };
    vi.spyOn(horizon, "offers").mockImplementation(() => {
      let who = "", limit = 10;
      const page = (from: number): any => {
        const all = this.offersOf(who).sort((x, y) => Number(x.id) - Number(y.id));
        const records = all.slice(from, from + limit).map((o) => ({ id: o.id, selling: assetJson(o.selling), buying: assetJson(o.buying), amount: fromStroops(o.amount), price_r: { n: o.n, d: o.d } }));
        return { records, next: async () => { count("offers.next"); return page(from + limit); } };
      };
      const b: any = { forAccount: (a: string) => { who = a; return b; }, limit: (n: number) => { limit = Math.min(n, 200); return b; }, call: async () => { count("offers"); return page(0); } };
      return b;
    });

    vi.spyOn(horizon, "submitTransaction").mockImplementation(async (tx: any) => {
      count("submitClassic");
      this.applyClassic(tx);
      const h = Buffer.from(tx.hash()).toString("hex");
      this.results.set(h, { status: "SUCCESS" });
      this.accepted.push({ kind: "classic", tx });
      this.close();
      if (this.faults.classicTimeoutOnce) { this.faults.classicTimeoutOnce = false; throw horizonError(504, { title: "Timeout" }); }
      return { hash: h } as any;
    });

    vi.spyOn(horizon, "transactions").mockImplementation(() => ({
      transaction: (h: string) => ({ call: async () => { if (!this.results.has(h)) throw horizonError(404, {}); return { successful: this.results.get(h)!.status === "SUCCESS" }; } }),
    }) as any);

    vi.spyOn(soroban, "getAccount").mockImplementation(async (addr: string) => {
      count("getAccount");
      const a = this.s.accounts.get(addr);
      if (!a) throw new Error(`Account not found: ${addr}`);
      const seq = this.faults.staleSeqOnce ? a.seq - 1n : a.seq;
      this.faults.staleSeqOnce = false;
      return new Account(addr, seq.toString());
    });

    vi.spyOn(soroban, "simulateTransaction").mockImplementation(async (tx: any) => {
      count("simulate");
      const base = { _parsed: true as const, id: "1", latestLedger: this.ledger, events: [] };
      try {
        const retval = this.invoke(tx, false);
        const own = sorobanDataOf(tx);
        const data = own ? new SorobanDataBuilder(own) : new SorobanDataBuilder();
        return { ...base, transactionData: data, minResourceFee: "100", result: { auth: [], retval } } as any;
      } catch (e: any) {
        return { ...base, error: String(e?.message ?? e) } as any;
      }
    });

    vi.spyOn(soroban, "sendTransaction").mockImplementation(async (tx: any) => {
      count("sendSoroban");
      const h = Buffer.from(tx.hash()).toString("hex");
      const src = this.s.accounts.get(tx.source);
      if (!src || BigInt(tx.sequence) !== src.seq + 1n) {
        const errorResult = new xdr.TransactionResult({ feeCharged: 100n, result: xdr.TransactionResultResult.txBadSeq(), ext: xdr.TransactionResultExt.v0() });
        return { status: "ERROR", hash: h, errorResult, latestLedger: this.ledger, latestLedgerCloseTime: 0 } as any;
      }
      if (Number(tx.fee) < this.faults.minInclusionFee) {
        const errorResult = new xdr.TransactionResult({ feeCharged: 0n, result: xdr.TransactionResultResult.txInsufficientFee(), ext: xdr.TransactionResultExt.v0() });
        return { status: "ERROR", hash: h, errorResult, latestLedger: this.ledger, latestLedgerCloseTime: 0 } as any;
      }
      if (!this.signedBy(tx, tx.source)) throw new Error("fake: unsigned soroban tx");
      src.seq = BigInt(tx.sequence);
      if (this.faults.sorobanFailOnce) {
        this.faults.sorobanFailOnce = false;
        this.lastFailure = "resource limit exceeded";
        this.results.set(h, { status: "FAILED" });
        this.close();
        return { status: "PENDING", hash: h, latestLedger: this.ledger, latestLedgerCloseTime: 0 } as any;
      }
      try {
        this.results.set(h, { status: "SUCCESS", returnValue: this.invoke(tx, true) });
        this.accepted.push({ kind: "soroban", tx });
      } catch (e) {
        this.lastFailure = String((e as Error)?.message ?? e);
        this.results.set(h, { status: "FAILED" });
      }
      this.close();
      if (this.faults.sorobanTimeoutOnce) { this.faults.sorobanTimeoutOnce = false; throw new Error("fetch failed: socket hang up"); }
      return { status: "PENDING", hash: h, latestLedger: this.ledger, latestLedgerCloseTime: 0 } as any;
    });

    vi.spyOn(soroban, "getTransaction").mockImplementation(async (h: string) => {
      const r = this.results.get(h);
      return (r ? { status: r.status === "SUCCESS" ? rpc.Api.GetTransactionStatus.SUCCESS : rpc.Api.GetTransactionStatus.FAILED, returnValue: r.returnValue }
        : { status: rpc.Api.GetTransactionStatus.NOT_FOUND }) as any;
    });

    vi.spyOn(soroban, "getContractData").mockImplementation(async (c: any) => {
      const id = typeof c === "string" ? c : c.contractId();
      if (!this.s.contracts.has(id)) throw new Error(`Contract data not found for ${id}`);
      return { liveUntilLedgerSeq: this.s.contracts.get(id)!.liveUntil } as any;
    });

    vi.spyOn(soroban, "getLedgerEntries").mockImplementation(async (...keys: xdr.LedgerKey[]) => {
      count("getLedgerEntries");
      const entries = keys.flatMap((k) => {
        const id = contractOf(k), c = this.s.contracts.get(id);
        if (!c) return [];
        const lag = this.hidden.get(id);
        if (lag) { this.hidden.set(id, lag - 1); return []; }
        return [{ key: k, liveUntilLedgerSeq: c.liveUntil, lastModifiedLedgerSeq: this.ledger }];
      });
      return { latestLedger: this.ledger, entries } as any;
    });

    vi.spyOn(soroban, "getFeeStats").mockImplementation(async () => {
      count("getFeeStats");
      const d = (p99: number) => ({ max: String(p99), min: "100", mode: "100", p10: "100", p20: "100", p30: "100", p40: "100", p50: "100", p60: "100", p70: "100", p80: "100", p90: "100", p95: "100", p99: String(p99), transactionCount: "10", ledgerCount: 10 });
      return { inclusionFee: d(this.feeStats.classic), sorobanInclusionFee: d(this.feeStats.soroban), latestLedger: this.ledger } as any;
    });
    vi.spyOn(soroban, "getLatestLedger").mockImplementation(async () => ({ id: "x", sequence: this.ledger, protocolVersion: 23, closeTime: String(1_767_000_000 + this.ledger * 5) }) as any);
    return this;
  }
}

/** Await a promise while fast-forwarding the retry/backoff sleeps (vi.useFakeTimers must be on). */
export async function fastForward<T>(p: Promise<T>): Promise<T> {
  let done = false;
  p.then(() => { done = true; }, () => { done = true; });
  while (!done) await vi.advanceTimersByTimeAsync(1_000);
  return p;
}
