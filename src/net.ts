import { Horizon, rpc, Keypair, TransactionBuilder, Networks, Transaction, FeeBumpTransaction, xdr } from "@stellar/stellar-sdk";

export const TESTNET = {
  horizonUrl: process.env.SEEDBED_HORIZON_URL ?? "https://horizon-testnet.stellar.org",
  rpcUrl: process.env.SEEDBED_RPC_URL ?? "https://soroban-testnet.stellar.org",
  friendbotUrl: process.env.SEEDBED_FRIENDBOT_URL ?? "https://friendbot.stellar.org",
  passphrase: Networks.TESTNET,
};

export const horizon = new Horizon.Server(TESTNET.horizonUrl);
export const soroban = new rpc.Server(TESTNET.rpcUrl);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

/** Submit a classic tx via Horizon. Returns the tx hash. */
export async function submitClassic(tx: Transaction | FeeBumpTransaction): Promise<string> {
  return retry(async () => {
    try {
      const res = await horizon.submitTransaction(tx);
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

/** Simulate, assemble, sign and submit a Soroban tx via RPC; waits for the result. */
export async function submitSoroban(tx: Transaction, signers: Keypair[]): Promise<{ hash: string; returnValue?: xdr.ScVal }> {
  const sim = await retry(() => soroban.simulateTransaction(tx), "simulate");
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulation failed: ${sim.error}`);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  for (const s of signers) prepared.sign(s);
  const sent = await retry(async () => {
    const r = await soroban.sendTransaction(prepared);
    if (r.status === "TRY_AGAIN_LATER") throw new Error("TRY_AGAIN_LATER queue full");
    if (r.status === "ERROR") throw new Error(`send failed: ${(r.errorResult as any)?.result()?.switch()?.name ?? "unknown"}`);
    return r;
  }, "sendTransaction");
  for (let i = 0; i < 60; i++) {
    const got = await retry(() => soroban.getTransaction(sent.hash), "getTransaction");
    if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return { hash: sent.hash, returnValue: got.returnValue };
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
