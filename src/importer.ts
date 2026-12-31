// `seedbed import`: read a real mainnet market (read-only, public Horizon, no keys) and write a seedbed.yaml that
// reproduces its shape on testnet with your own look-alike assets: the same price levels, the same depth profile
// (scaled), the classic AMM pool's reserve ratio, stamped with the mainnet ledger it was read at.
import { Document, isScalar, visit } from "yaml";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { validateScenario, type Scenario } from "./scenario.js";

/** The bundled JSON schema, as a path relative to the file being written (for the yaml-language-server modeline). */
export function schemaRefFor(outFile: string, schema = join(dirname(fileURLToPath(import.meta.url)), "..", "schema", "seedbed.schema.json")): string {
  return relative(dirname(resolve(outFile)), schema).split(sep).join("/");
}

export const MAINNET_HORIZON = process.env.SEEDBED_MAINNET_HORIZON_URL ?? "https://horizon.stellar.org";
/** Circle's mainnet issuers, so `--base EURC --quote USDC` works without typing them. */
export const KNOWN_MAINNET: Record<string, string> = {
  USDC: "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  EURC: "EURC:GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
  XLM: "native",
};

interface Level { price: string; amount: string }
/** Raw mainnet read, kept as-is so tests can replay it. */
export interface Snapshot {
  horizon: string;
  ledger: number;
  closed_at: string;
  base: string;  // "native" | "CODE:ISSUER"
  quote: string;
  order_book: { bids: Level[]; asks: Level[] };
  pool: { id: string; reserves: { asset: string; amount: string }[] } | null;
}

const assetParams = (prefix: string, k: string) => {
  if (k === "native") return `${prefix}_asset_type=native`;
  const [code, issuer] = k.split(":");
  return `${prefix}_asset_type=${code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12"}&${prefix}_asset_code=${code}&${prefix}_asset_issuer=${issuer}`;
};
export const resolveMainnetAsset = (a: string) => {
  const k = KNOWN_MAINNET[a.toUpperCase()] ?? a;
  if (k !== "native" && !/^[A-Za-z0-9]{1,12}:G[A-Z2-7]{55}$/.test(k)) throw new Error(`asset "${a}": use XLM, USDC, EURC or CODE:ISSUER`);
  return k;
};

async function getJson(url: string): Promise<any> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`GET ${url}: ${r.status}`);
  return r.json();
}

/** Read-only: three public GETs against mainnet Horizon. */
export async function readMainnetMarket(base: string, quote: string, levels = 20, horizon = MAINNET_HORIZON): Promise<Snapshot> {
  const [root, book, pools] = await Promise.all([
    getJson(`${horizon}/`),
    getJson(`${horizon}/order_book?${assetParams("selling", base)}&${assetParams("buying", quote)}&limit=${levels}`),
    getJson(`${horizon}/liquidity_pools?reserves=${[base, quote].join(",")}&limit=1`),
  ]);
  const pool = pools?._embedded?.records?.[0];
  return {
    horizon, ledger: root.history_latest_ledger, closed_at: root.history_latest_ledger_closed_at, base, quote,
    order_book: { bids: book.bids.map((l: Level) => ({ price: l.price, amount: l.amount })), asks: book.asks.map((l: Level) => ({ price: l.price, amount: l.amount })) },
    pool: pool ? { id: pool.id, reserves: pool.reserves.map((x: any) => ({ asset: x.asset, amount: x.amount })) } : null,
  };
}

const code = (k: string) => (k === "native" ? "XLM" : k.split(":")[0]);
const round7 = (n: number) => Math.round(n * 1e7) / 1e7;

export interface ImportOptions { name: string; /** $schema path for editors, relative to the output file */ schema?: string; levels?: number; /** max base amount per side on testnet (scales everything) */ maxDepth?: number; ammQuote?: number }

/**
 * Pure: snapshot -> scenario. Horizon's bid `amount` is in the quote asset, so base = amount / price.
 * Amounts are scaled by one factor so the biggest side fits `maxDepth` base units (XLM books must fit friendbot's 10k).
 */
export function scenarioFromSnapshot(s: Snapshot, o: ImportOptions): { scenario: Scenario; yaml: string; scale: number } {
  const n = o.levels ?? 10;
  const asks = s.order_book.asks.slice(0, n).map((l) => [Number(l.price), Number(l.amount)] as [number, number]);
  const bids = s.order_book.bids.slice(0, n).map((l) => [Number(l.price), Number(l.amount) / Number(l.price)] as [number, number]);
  if (!asks.length || !bids.length) throw new Error(`mainnet ${code(s.base)}/${code(s.quote)} book has an empty side at ledger ${s.ledger}`);
  const maxDepth = o.maxDepth ?? (s.base === "native" ? 3000 : 20000);
  const sideMax = Math.max(asks.reduce((t, x) => t + x[1], 0), bids.reduce((t, x) => t + x[1], 0));
  const scale = Math.min(1, maxDepth / sideMax);
  const sc = (l: [number, number][]) => l.map(([p, a]) => [p, round7(a * scale)] as [number, number]).filter(([, a]) => a >= 1e-7);

  const b = code(s.base), q = code(s.quote);
  const issued = [b, q].filter((c) => c !== "XLM");
  const doc: any = {
    version: 1,
    name: o.name,
    accounts: ["issuer", "maker", "trader"],
    assets: Object.fromEntries(issued.map((c) => [c, { issuer: "issuer", sac: true, distribute: { trader: 1000 } }])),
    books: [{ pair: `${b}/${q}`, maker: "maker", offers: { asks: sc(asks), bids: sc(bids) } }],
  };
  if (s.pool) {
    const amt = (k: string) => Number(s.pool!.reserves.find((x) => x.asset === k)?.amount ?? 0);
    const ratio = amt(s.quote) / amt(s.base); // quote per base
    if (ratio > 0) {
      const qAmt = o.ammQuote ?? (s.base === "native" ? 300 : 2000);
      doc.amm = [{ pair: `${b}/${q}`, provider: "maker", amounts: [round7(qAmt / ratio), qAmt] }];
    }
  }
  const scenario = validateScenario(structuredClone(doc));
  const best = (l: [number, number][], f: (...x: number[]) => number) => f(...l.map((x) => x[0]));
  const header = [
    ...(o.schema ? [`# yaml-language-server: $schema=${o.schema}`] : []),
    `# Imported by \`seedbed import\` from Stellar mainnet (read-only, ${s.horizon}) at ledger ${s.ledger}, ${s.closed_at}.`,
    `# Source: ${code(s.base)} ${s.base === "native" ? "(native)" : s.base.split(":")[1]} / ${code(s.quote)} ${s.quote === "native" ? "(native)" : s.quote.split(":")[1]}.`,
    `# Top ${asks.length} asks and ${bids.length} bids at their mainnet prices (best bid ${best(bids, Math.max)}, best ask ${best(asks, Math.min)});`,
    `# amounts x${round7(scale)} so a side fits ${maxDepth} ${b}.${s.pool ? ` AMM: mainnet pool ${s.pool.id.slice(0, 8)}… reserve ratio.` : ""}`,
    `# On testnet the assets are look-alikes from your own issuer.`,
  ].join("\n");
  const d = new Document(doc);
  visit(d, { Seq(_, node) { if (node.items.every((i) => isScalar(i))) node.flow = true; } }); // [price, amount] on one line
  return { scenario, yaml: `${header}\n${d.toString({ lineWidth: 0 })}`, scale };
}
