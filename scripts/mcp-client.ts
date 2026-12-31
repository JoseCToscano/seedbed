// Scripted MCP client: drives the seedbed MCP server over stdio the way an agent would, against real testnet.
// Usage: SEEDBED_HOME=/tmp/fresh pnpm tsx scripts/mcp-client.ts   (the server keeps scenarios, locks and its seed there)
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";

const home = process.env.SEEDBED_HOME;
const transport = new StdioClientTransport({ command: "npx", args: ["tsx", "src/mcp.ts"], env: { ...getDefaultEnvironment(), ...(home ? { SEEDBED_HOME: home } : {}) } });
const client = new Client({ name: "seedbed-scripted-client", version: "0.1.0" });
await client.connect(transport);

const call = async (name: string, args: Record<string, unknown>) => {
  console.log(`\n>>> ${name} ${JSON.stringify(args)}`);
  // apply can take minutes (a Blend stack is ~20 txs); the server sends a progress notification per transaction
  const r: any = await client.callTool({ name, arguments: args }, undefined, {
    timeout: 120_000, resetTimeoutOnProgress: true, maxTotalTimeout: 900_000,
    onprogress: (p) => console.log(`  … ${p.progress}: ${p.message ?? ""}`),
  });
  const out = r.content[0].text;
  console.log(r.isError ? `ERROR: ${out}` : out);
  if (r.isError) process.exitCode = 1;
  return r.isError ? undefined : JSON.parse(out);
};

console.log("tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));
// "Give me EURC/USDC at 1.08 with 10k depth"
const first = await call("seedbed_market", { base: "EURC", quote: "USDC", mid: 1.08, depth: 10000, amm: true, soroswap: true, name: "agent-eurc-usdc" });
const second = await call("seedbed_market", { base: "EURC", quote: "USDC", mid: 1.08, depth: 10000, amm: true, soroswap: true, name: "agent-eurc-usdc" });
if (first && second) console.log(`\nidempotent: second call applied ${second.applied.length} change(s)`);
await call("seedbed_wallets", { asset: "USDC", wallets: { payer: 250, payee: 0 }, name: "agent-pay" });
await call("seedbed_plan", { name: "agent-pay" });
// "Give me an active Blend pool where I can borrow USDC against XLM"
const lend = await call("seedbed_lending_pool", { collateral: "XLM", prices: { USDC: 1, XLM: 0.12 }, supply: 5000, collateral_amount: 4000, borrow: 200, name: "agent-lending" });
if (lend) console.log(`\nblend pool ${lend.addresses.blend.pools.main.address} status ${lend.addresses.blend.pools.main.status}`);
await call("seedbed_plan", { name: "agent-lending" });
// "Is my FX env healthy?"
await call("seedbed_doctor", { name: "agent-eurc-usdc" });
// "Copy the real mainnet EURC/USDC book onto testnet" (mainnet is read-only), then build it
const imp = await call("seedbed_import_market", { base: "EURC", quote: "USDC", levels: 5, name: "agent-mainnet-fx" });
if (imp) await call("seedbed_apply", { name: imp.name });
await client.close();
