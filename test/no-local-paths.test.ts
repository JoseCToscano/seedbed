// Guard: no tracked file may leak a local machine path or a temp/session directory.
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BAD = /\/Users\/|\/home\/[a-z]|\/private\/tmp|claude-[0-9]/;

describe("tracked files", () => {
  it("contain no local paths (/Users/, /home/<user>, /private/tmp, session dirs)", () => {
    const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean)
      .filter((f) => !/\.(gif|png|jpe?g|ico)$/.test(f) && f !== "test/no-local-paths.test.ts");
    const hits = files.filter((f) => BAD.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
