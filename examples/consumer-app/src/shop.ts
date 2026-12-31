// A tiny payments app, written the way any Stellar app is: plain @stellar/stellar-sdk, no seedbed imports.
// Customers swap XLM into USDC on the SDEX and pay a shop in USDC.
import { Asset, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

export const horizon = new Horizon.Server(process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org");

async function submit(kp: Keypair, op: ReturnType<typeof Operation.payment>) {
  const tx = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: "10000", networkPassphrase: Networks.TESTNET })
    .addOperation(op).setTimeout(60).build();
  tx.sign(kp);
  return (await horizon.submitTransaction(tx)).hash;
}

/** Best price the SDEX gives for selling `xlm` XLM into USDC right now. */
export async function quoteXlmToUsdc(usdc: Asset, xlm: string): Promise<number> {
  const paths = await horizon.strictSendPaths(Asset.native(), xlm, [usdc]).call();
  if (!paths.records.length) throw new Error("no XLM -> USDC path: is the book empty?");
  return Math.max(...paths.records.map((p) => Number(p.destination_amount)));
}

/** Sell `xlm` XLM for at least `minUsdc` USDC (slippage guard). */
export const swapXlmToUsdc = (kp: Keypair, usdc: Asset, xlm: string, minUsdc: string) =>
  submit(kp, Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: xlm, destination: kp.publicKey(), destAsset: usdc, destMin: minUsdc }));

export const payUsdc = (kp: Keypair, usdc: Asset, to: string, amount: string) =>
  submit(kp, Operation.payment({ destination: to, asset: usdc, amount }));

export async function usdcBalance(account: string, usdc: Asset): Promise<number> {
  const a = await horizon.loadAccount(account);
  const b = a.balances.find((x: any) => x.asset_code === usdc.getCode() && x.asset_issuer === usdc.getIssuer());
  return Number(b?.balance ?? 0);
}
