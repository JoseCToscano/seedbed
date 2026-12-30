// Scripted MCP client: drives the seedbed MCP server over stdio the way an agent would, against real testnet.
// Usage: pnpm tsx scripts/mcp-client.ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({ command: "npx", args: ["tsx", "src/mcp.ts"] });
const client = new Client({ name: "seedbed-scripted-client", version: "0.1.0" });
await client.connect(transport);

const call = async (name: string, args: Record<string, unknown>) => {
  console.log(`\n>>> ${name} ${JSON.stringify(args)}`);
  const r: any = await client.callTool({ name, arguments: args });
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
await client.close();
