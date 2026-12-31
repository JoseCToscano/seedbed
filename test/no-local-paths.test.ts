// Guard: no tracked or published file may leak a local machine path, a temp/session directory or a personal address.
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BAD = /\/Users\/|\/home\/[a-z]|\/private\/tmp|claude-[0-9]|gmail\.com|useboom/i;
const scan = (files: string[]) =>
  files.filter((f) => !/\.(gif|png|jpe?g|ico)$/.test(f) && f !== "test/no-local-paths.test.ts")
    .filter((f) => BAD.test(readFileSync(f, "utf8")));

describe("tracked files", () => {
  it("contain no local paths (/Users/, /home/<user>, /private/tmp, session dirs) or personal addresses", () => {
    expect(scan(execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean))).toEqual([]);
  });
});

describe("npm tarball", () => {
  // --ignore-scripts: lists what is on disk without building; dist/ is covered once it has been built.
  const packed: string[] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8" }))[0]
    .files.map((f: { path: string }) => f.path);
  it("ships the CLI, the examples and no secrets, seeds, lock files or evidence", () => {
    expect(packed).toContain("package.json");
    expect(packed).toContain("examples/stablecoin-fx.yaml");
    expect(packed.filter((f) => /(^|\/)\.env|\.seedbed|\.secret|lock\.json$|^docs\/|^test\/|^src\/|^scratch\//.test(f))).toEqual([]);
  });
  it("contains no local paths or personal addresses", () => {
    expect(scan(packed)).toEqual([]);
  });
});
