/** Asset key: "native" or "CODE:ISSUER". Pool-share balances use "pool:<hex id>". */
export type AssetKey = string;

export interface ChainOffer { id: string; selling: AssetKey; buying: AssetKey; amount: string; price_n: number; price_d: number }
export interface ChainAccount { balances: Record<AssetKey, string>; offers: ChainOffer[] }
export interface ChainState {
  /** undefined = account does not exist on chain */
  accounts: Record<string, ChainAccount | undefined>;
  /** whether the SAC for an asset is deployed */
  sacs: Record<AssetKey, boolean>;
  /** Soroswap pair keyed by "keyA|keyB" as written in the scenario; undefined = no pair */
  soroswap: Record<string, { address: string; reserves: [string, string] } | undefined>;
  /** ledgers left before each contract instance's TTL runs out (negative = archived); latest ledger for context */
  ttl?: Record<string, number>;
  blend?: BlendState;
}

export interface Resolved {
  accounts: Record<string, string>;
  assets: Record<string, AssetKey>;
  /** precomputed private Blend stack addresses (deterministic from the seed) */
  blend?: import("./blend.js").BlendAddrs;
}

export interface BlendPoolState { exists: boolean; status: number | null; reserves: string[]; backstopShares: string; positions: Record<string, boolean> }
export interface BlendState {
  stackReady: boolean;
  oracleReady: boolean;
  /** SAC address -> { price in 7-decimal USD, unix timestamp } */
  prices: Record<string, { price: string; ts: number }>;
  pools: Record<string, BlendPoolState>;
  now: number;
}

export type Action =
  | { kind: "fund"; account: string }
  | { kind: "trust"; account: string; asset: AssetKey }
  | { kind: "mint"; asset: AssetKey; to: string; amount: string }
  | { kind: "deploySac"; asset: AssetKey }
  | { kind: "ammDeposit"; account: string; assets: [AssetKey, AssetKey]; amounts: [string, string]; poolId: string; trustShare: boolean }
  | { kind: "cancelOffer"; account: string; offer: ChainOffer }
  | { kind: "createOffer"; account: string; side: "ask" | "bid"; base: AssetKey; quote: AssetKey; price: string; amount: string }
  | { kind: "soroswapAdd"; account: string; assets: [AssetKey, AssetKey]; amounts: [string, string]; pairKey: string }
  | { kind: "extendTtl"; contracts: string[]; restore: boolean; ledgers: number }
  | { kind: "blendStack"; admin: string; blnd: string; usdc: string }
  | { kind: "blendOracle"; admin: string; prices: Record<string, string>; label: Record<string, string> }
  | { kind: "blendPool"; admin: string; name: string; reserves: { asset: string; preset: "stable" | "volatile"; code: string }[]; deposit: boolean; activate: boolean }
  | { kind: "blendPosition"; pool: string; account: string; requests: { type: "supply" | "supplyCollateral" | "borrow"; asset: string; code: string; amount: string }[] }
  // destroy only
  | { kind: "ammWithdraw"; account: string; poolId: string; shares: string }
  | { kind: "burn"; account: string; asset: AssetKey; amount: string }
  | { kind: "untrust"; account: string; asset: AssetKey; pool?: [AssetKey, AssetKey] }
  | { kind: "merge"; account: string; into: string };

export interface Plan { actions: Action[]; warnings: string[] }
