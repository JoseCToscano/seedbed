// Stellar amounts have 7 decimals. Keep them as bigint stroops internally.
export const STROOPS = 10_000_000n;

export function toStroops(v: number | string): bigint {
  const s = typeof v === "number" ? v.toFixed(7) : v.trim();
  const m = /^(\d+)(?:\.(\d{0,7})\d*)?$/.exec(s);
  if (!m) throw new Error(`invalid amount: ${v}`);
  return BigInt(m[1]) * STROOPS + BigInt((m[2] ?? "").padEnd(7, "0"));
}

export function fromStroops(b: bigint): string {
  const neg = b < 0n;
  const a = neg ? -b : b;
  return `${neg ? "-" : ""}${a / STROOPS}.${(a % STROOPS).toString().padStart(7, "0")}`;
}
