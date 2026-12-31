import { Keypair, Operation, SorobanDataBuilder, LiquidityPoolAsset, LiquidityPoolFeeV18, Contract, Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { Action, Resolved } from "./types.js";
import { builder, bumpedFee, classicLanded, feeBid, friendbot, sourceAccount, submitClassic, sendSorobanOp } from "./net.js";
import { toAsset, poolIdFor, describeAction } from "./planner.js";
import { sacAddress, SOROSWAP_TESTNET } from "./chain.js";
import { toStroops } from "./amount.js";
import { joinComet, ensureBlendStack, ensureOracle, ensurePool, seedBlendPool, REQUEST, STABLE_RESERVE, VOLATILE_RESERVE } from "./blend.js";

export interface TxRecord { hash: string; kind: "friendbot" | "classic" | "soroban"; summary: string[] }

const MAX_OPS = 100;
const MAX_SIGNERS = 20; // protocol limit on signatures per transaction envelope

function classicOps(a: Action): xdr.Operation[] {
  switch (a.kind) {
    case "trust": return [Operation.changeTrust({ asset: toAsset(a.asset), source: a.account })];
    case "mint": return [Operation.payment({ source: a.asset.split(":")[1], destination: a.to, asset: toAsset(a.asset), amount: a.amount })];
    case "ammDeposit": {
      const { ordered } = poolIdFor(...a.assets);
      const [x, y] = ordered ? a.assets : [a.assets[1], a.assets[0]];
      const [ax, ay] = ordered ? a.amounts : [a.amounts[1], a.amounts[0]];
      const price = Number(ax) / Number(ay);
      const ops: xdr.Operation[] = [];
      if (a.trustShare) ops.push(Operation.changeTrust({ asset: new LiquidityPoolAsset(toAsset(x), toAsset(y), LiquidityPoolFeeV18), source: a.account }));
      ops.push(Operation.liquidityPoolDeposit({ source: a.account, liquidityPoolId: a.poolId, maxAmountA: ax, maxAmountB: ay, minPrice: (price * 0.9).toFixed(7), maxPrice: (price * 1.1).toFixed(7) }));
      return ops;
    }
    case "cancelOffer": return [Operation.manageSellOffer({ source: a.account, selling: toAsset(a.offer.selling), buying: toAsset(a.offer.buying), amount: "0", price: { n: a.offer.price_n, d: a.offer.price_d }, offerId: a.offer.id })];
    case "createOffer": return [a.side === "ask"
      ? Operation.manageSellOffer({ source: a.account, selling: toAsset(a.base), buying: toAsset(a.quote), amount: a.amount, price: a.price })
      : Operation.manageBuyOffer({ source: a.account, selling: toAsset(a.quote), buying: toAsset(a.base), buyAmount: a.amount, price: a.price })];
    case "ammWithdraw": return [Operation.liquidityPoolWithdraw({ source: a.account, liquidityPoolId: a.poolId, amount: a.shares, minAmountA: "0", minAmountB: "0" })];
    case "burn": return [Operation.payment({ source: a.account, destination: a.asset.split(":")[1], asset: toAsset(a.asset), amount: a.amount })];
    case "untrust": return [Operation.changeTrust({ source: a.account, limit: "0", asset: a.asset.startsWith("pool:") ? poolShare(a) : toAsset(a.asset) })];
    case "merge": return [Operation.accountMerge({ source: a.account, destination: a.into })];
    default: return [];
  }
}

function poolShare(a: Extract<Action, { kind: "untrust" }>) {
  if (!a.pool) throw new Error(`unknown pool ${a.asset}: not declared in the scenario`);
  const [x, y] = poolIdFor(...a.pool).ordered ? a.pool : [a.pool[1], a.pool[0]];
  return new LiquidityPoolAsset(toAsset(x), toAsset(y), LiquidityPoolFeeV18);
}

/** Accounts whose signature an action's ops need. */
function signersOf(a: Action): string[] {
  if (a.kind === "mint") return [a.asset.split(":")[1]];
  return "account" in a ? [a.account] : [];
}

export async function execute(actions: Action[], r: Resolved, keys: Map<string, Keypair>, feePayer: string, onTx: (t: TxRecord) => void = () => {}): Promise<TxRecord[]> {
  const out: TxRecord[] = [];
  const rec = (t: TxRecord) => { out.push(t); onTx(t); };
  const kp = (addr: string) => { const k = keys.get(addr); if (!k) throw new Error(`no key for ${addr}`); return k; };

  for (const a of actions) if (a.kind === "fund") { await friendbot(a.account); rec({ hash: "", kind: "friendbot", summary: [describeAction(a, r)] }); }

  // Classic actions, in planner order, batched into txs of <= 100 ops.
  let batch: { ops: xdr.Operation[]; signers: Set<string>; summary: string[] } = { ops: [], signers: new Set(), summary: [] };
  const flush = async () => {
    if (!batch.ops.length) return;
    let fee = await feeBid("classic"), bumped = false;
    for (let i = 0; ; i++) {
      const b = builder(await sourceAccount(feePayer), String(fee));
      batch.ops.forEach((o) => b.addOperation(o));
      const tx = b.setTimeout(120).build();
      tx.sign(kp(feePayer));
      for (const s of batch.signers) if (s !== feePayer) tx.sign(kp(s));
      const hash = Buffer.from(tx.hash()).toString("hex");
      try {
        rec({ hash: await submitClassic(tx), kind: "classic", summary: batch.summary });
        break;
      } catch (e: any) {
        const next = bumped ? undefined : bumpedFee("classic", fee, e); // rejected before applying: no seq used, safe to resend
        if (next) { fee = next; bumped = true; continue; }
        if (i >= 3 || !/tx_bad_seq/.test(String(e?.message))) throw e;
        await new Promise((r) => setTimeout(r, 3000));
        // bad_seq after a timeout can mean our own earlier attempt landed: never resubmit a batch that already applied
        if (await classicLanded(hash)) { rec({ hash, kind: "classic", summary: batch.summary }); break; }
      }
    }
    batch = { ops: [], signers: new Set(), summary: [] };
  };
  for (const a of actions) {
    const ops = classicOps(a);
    if (!ops.length) continue;
    const signers = new Set([...batch.signers, ...signersOf(a), feePayer]);
    if (batch.ops.length + ops.length > MAX_OPS || signers.size > MAX_SIGNERS) await flush();
    batch.ops.push(...ops);
    signersOf(a).forEach((s) => batch.signers.add(s));
    batch.summary.push(describeAction(a, r));
  }
  await flush();

  for (const a of actions) {
    if (a.kind === "deploySac") {
      rec({ hash: (await sendSorobanOp(kp(feePayer), Operation.createStellarAssetContract({ asset: toAsset(a.asset) }))).hash, kind: "soroban", summary: [describeAction(a, r)] });
    }
    if (a.kind === "extendTtl") {
      const keysFp = a.contracts.map((c) => new Contract(c).getFootprint());
      if (a.restore) {
        const res = await sendSorobanOp(kp(feePayer), Operation.restoreFootprint({}), (b) => b.setSorobanData(new SorobanDataBuilder().setReadWrite(keysFp).build()));
        rec({ hash: res.hash, kind: "soroban", summary: [`restore ${a.contracts.length} archived contract instance(s)`] });
      }
      const res = await sendSorobanOp(kp(feePayer), Operation.extendFootprintTtl({ extendTo: a.ledgers }), (b) => b.setSorobanData(new SorobanDataBuilder().setReadOnly(keysFp).build()));
      rec({ hash: res.hash, kind: "soroban", summary: [describeAction(a, r)] });
    }
    if (a.kind === "soroswapAdd") {
      const deadline = nativeToScVal(BigInt(Math.floor(Date.now() / 1000) + 600), { type: "u64" });
      const i128 = (v: string) => nativeToScVal(toStroops(v), { type: "i128" });
      const call = new Contract(SOROSWAP_TESTNET.router).call("add_liquidity",
        new Address(sacAddress(a.assets[0])).toScVal(), new Address(sacAddress(a.assets[1])).toScVal(),
        i128(a.amounts[0]), i128(a.amounts[1]), i128("0"), i128("0"), new Address(a.account).toScVal(), deadline);
      rec({ hash: (await sendSorobanOp(kp(a.account), call)).hash, kind: "soroban", summary: [describeAction(a, r)] });
    }
  }
  // Private Blend stack: each ensure* step re-checks the chain, so a half-finished run resumes where it stopped.
  const blendLog = (summary: string[]) => (step: string, hash: string) => rec({ hash, kind: "soroban", summary: [...summary, `    ${step}`] });
  for (const a of actions) {
    if (!a.kind.startsWith("blend")) continue;
    if (!r.blend) throw new Error("blend actions need resolved blend addresses");
    const head = [describeAction(a, r)];
    if (a.kind === "blendStack") {
      await ensureBlendStack(kp(a.admin), r.blend, { blnd: sacAddress(r.assets.BLND), usdc: sacAddress(r.assets.USDC), cometBlnd: toStroops(a.blnd), cometUsdc: toStroops(a.usdc) }, blendLog(head));
    } else if (a.kind === "blendOracle") {
      await ensureOracle(kp(a.admin), r.blend, Object.fromEntries(Object.entries(a.prices).map(([k, p]) => [k, toStroops(p)])), blendLog(head));
    } else if (a.kind === "blendPool") {
      // each pool gets its own comet LP: the first pool takes what init minted, later pools mint 100 LP more via join_pool
      let deposit: bigint | null = null;
      if (a.deposit) {
        const { readContract } = await import("./chain.js");
        const blend = r.blend;
        const lp = async () => (await readContract(blend.comet, "balance", [new Address(a.admin).toScVal()])) as bigint;
        if ((await lp()) === 0n) await joinComet(kp(a.admin), r.blend, 100n * 10_000_000n, blendLog(head));
        deposit = await lp();
      }
      await ensurePool(kp(a.admin), r.blend, a.name, {
        reserves: a.reserves.map((x) => ({ asset: x.asset, config: x.preset === "stable" ? STABLE_RESERVE : VOLATILE_RESERVE })),
        deposit, activate: a.activate, log: blendLog(head),
      });
    } else if (a.kind === "blendPosition") {
      const res = await seedBlendPool(r.blend.pools[a.pool], kp(a.account), a.requests.map((q) => ({ request_type: REQUEST[q.type], address: q.asset, amount: toStroops(q.amount) })));
      rec({ hash: res.hash, kind: "soroban", summary: head });
    }
  }
  return out;
}
