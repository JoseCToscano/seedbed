import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/mcp-server.js";

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(mkdtempSync(join(tmpdir(), "seedbed-"))).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

describe("MCP server (offline)", () => {
  it("exposes the seedbed tools", async () => {
    const c = await connect();
    const names = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["seedbed_addresses", "seedbed_apply", "seedbed_doctor", "seedbed_import_market", "seedbed_lending_pool", "seedbed_list_scenarios", "seedbed_market", "seedbed_plan", "seedbed_wallets", "seedbed_write_env"]);
  });

  it("lists the bundled examples", async () => {
    const c = await connect();
    const r: any = await c.callTool({ name: "seedbed_list_scenarios", arguments: {} });
    expect(JSON.parse(r.content[0].text).examples.sort()).toEqual(["agent-payments", "lending-demo", "mainnet-eurc-usdc", "stablecoin-fx"]);
  });

  it("returns a tool error, not a crash, for an invalid scenario", async () => {
    const c = await connect();
    const r: any = await c.callTool({ name: "seedbed_plan", arguments: { yaml: "version: 1\nname: x\naccounts: []\n" } });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/invalid scenario/);
  });
});
