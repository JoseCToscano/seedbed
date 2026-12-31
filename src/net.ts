import { Account, Horizon, rpc, Keypair, TransactionBuilder, Networks, Transaction, FeeBumpTransaction, xdr } from "@stellar/stellar-sdk";

export const TESTNET = {
  horizonUrl: process.env.SEEDBED_HORIZON_URL ?? "https://horizon-testnet.stellar.org",
  rpcUrl: process.env.SEEDBED_RPC_URL ?? "https://soroban-testnet.stellar.org",
  friendbotUrl: process.env.SEEDBED_FRIENDBOT_URL ?? "https://friendbot.stellar.org",
  passphrase: Networks.TESTNET,
};

export const horizon = new Horizon.Server(TESTNET.horizonUrl);
export const soroban = new rpc.Server(TESTNET.rpcUrl);

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries transient network failures (queue full, 429/5xx, timeouts). */
export async function retry<T>(fn: () => Promise<T>, label: string, tries = 6): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e: any) {
      last = e;
      const status = e?.response?.status;
      const text = JSON.stringify(e?.response?.data ?? e?.message ?? "");
      const transient = status === 429 || status === 503 || status === 504 || status === 502 ||
        /queue|TRY_AGAIN_LATER|timeout|ECONNRESET|ETIMEDOUT|fetch failed|socket/i.test(text);
      if (!transient) throw e;
      await sleep(1000 * 2 ** i);
    }
  }
  throw new Error(`${label}: gave up after ${tries} tries: ${String((last as any)?.message ?? last)}`);
}

export async function friendbot(publicKey: string): Promise<void> {
  await retry(async () => {
    const r = await fetch(`${TESTNET.friendbotUrl}?addr=${encodeURIComponent(publicKey)}`);
    if (r.ok) return;
    const body = await r.text();
    if (/createAccountAlreadyExist|op_already_exists|already funded/.test(body)) return;
    const err: any = new Error(`friendbot ${r.status}: ${body.slice(0, 200)}`);
    err.response = { status: r.status, data: body };
    throw err;
  }, "friendbot");
}

// RPC and Horizon nodes behind a load balancer can lag a ledger behind; remember the last sequence we used per source.
const lastSeq = new Map<string, bigint>();
const remember = (tx: Transaction | FeeBumpTransaction) => {
  const inner = "innerTransaction" in tx ? tx.innerTransaction : tx;
  lastSeq.set(inner.source, BigInt(inner.sequence));
};

/** Account for building a tx, with a sequence number that is never behind what we already submitted. */
export async function sourceAccount(addr: string): Promise<Account> {
  const a = await retry(() => soroban.getAccount(addr), "getAccount");
  const chain = BigInt(a.sequenceNumber()), known = lastSeq.get(addr) ?? 0n;
  // a lagging node is a few txs behind; a far-off number means the account was recreated (testnet reset, merge)
  return new Account(addr, (known > chain && known - chain < 100n ? known : chain).toString());
}

/** Submit a classic tx via Horizon. Returns the tx hash. */
export async function submitClassic(tx: Transaction | FeeBumpTransaction): Promise<string> {
  return retry(async () => {
    try {
      const res = await horizon.submitTransaction(tx);
      remember(tx);
      return res.hash;
    } catch (e: any) {
      const codes = e?.response?.data?.extras?.result_codes;
      if (codes && !/TRY_AGAIN_LATER/.test(JSON.stringify(codes))) {
        throw Object.assign(new Error(`tx failed: ${JSON.stringify(codes)}`), { resultCodes: codes });
      }
      throw e;
    }
  }, "submitClassic");
}

function errorCode(er: any): string {
  try {
    const res = typeof er?.result === "function" ? er.result() : er?.result;
    if (typeof res?.type === "string") return res.type; // stellar-sdk 17 plain-object XDR, e.g. "tx_bad_seq"
    const sw = typeof res?.switch === "function" ? res.switch() : res?.switch;
    return sw?.name ?? (er?.toXDR ? er.toXDR("base64") : JSON.stringify(er));
  } catch {
    return "unknown";
  }
}

/** Simulate, assemble, sign and submit a Soroban tx via RPC; waits for the result. */
export async function submitSoroban(tx: Transaction, signers: Keypair[], onSent: (hash: string) => void = () => {}): Promise<{ hash: string; returnValue?: xdr.ScVal }> {
  const sim = await retry(() => soroban.simulateTransaction(tx), "simulate");
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  for (const s of signers) prepared.sign(s);
  onSent(Buffer.from(prepared.hash()).toString("hex"));
  const sent = await retry(async () => {
    const r = await soroban.sendTransaction(prepared);
    if (r.status === "TRY_AGAIN_LATER") throw new Error("TRY_AGAIN_LATER queue full");
    if (r.status === "ERROR") throw new Error(`send failed: ${errorCode(r.errorResult)}`);
    return r;
  }, "sendTransaction");
  for (let i = 0; i < 60; i++) {
    const got = await retry(() => soroban.getTransaction(sent.hash), "getTransaction");
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) { remember(prepared); return { hash: sent.hash, returnValue: got.returnValue }; }
    if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`soroban tx ${sent.hash} failed`);
    await sleep(1000);
  }
  throw new Error(`soroban tx ${sent.hash} not confirmed in 60s`);
}

/** Read-only contract call via simulation. */
export async function simulateRead(tx: Transaction): Promise<xdr.ScVal | undefined> {
  const sim = await retry(() => soroban.simulateTransaction(tx), "simulate");
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  return sim.result?.retval;
}

export function builder(account: { accountId(): string; sequenceNumber(): string; incrementSequenceNumber(): void }, fee = "10000") {
  return new TransactionBuilder(account as any, { fee, networkPassphrase: TESTNET.passphrase });
}

/**
 * Build (from a fresh sequence number), sign and submit a single Soroban operation.
 * Rebuilds on tx_bad_seq, which happens when an RPC node behind the load balancer lags a ledger.
 */
export async function sendSorobanOp(signer: Keypair, op: xdr.Operation, configure?: (b: TransactionBuilder) => TransactionBuilder) {
  const sent: string[] = [];
  for (let i = 0; ; i++) {
    const b = builder(await sourceAccount(signer.publicKey()), "1000000").addOperation(op).setTimeout(120);
    try {
      return await submitSoroban((configure ? configure(b) : b).build(), [signer], (h) => sent.push(h));
    } catch (e: any) {
      const msg = String(e?.message);
      // A tx that failed on-chain had no effect, so re-simulating and resending is safe. It happens when the simulating
      // node lags the one that applies the tx (e.g. a pair created right after its SACs: resource limit exceeded).
      if (i < 2 && /^soroban tx \w+ failed/.test(msg)) { await sleep(3000); continue; }
      if (i >= 3 || !/bad_seq|BadSeq/i.test(msg)) throw e;
      await sleep(3000);
      // a bad_seq can follow our own earlier attempt landing (e.g. after a timeout): don't run the call twice
      for (const h of sent) {
        const got = await retry(() => soroban.getTransaction(h), "getTransaction");
        if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: h, returnValue: got.returnValue };
      }
    }
  }
}

/** Whether a classic tx hash is in a closed ledger (successfully). */
export async function classicLanded(hash: string): Promise<boolean> {
  try {
    const t = await retry(() => horizon.transactions().transaction(hash).call(), "transaction");
    return (t as any).successful === true;
  } catch (e: any) {
    if (e?.response?.status === 404 || e?.name === "NotFoundError") return false;
    throw e;
  }
}
