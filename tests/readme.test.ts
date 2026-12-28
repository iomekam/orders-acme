import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("README", () => {
  it("documents version on the GET /health row", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const row = readme.split("\n").find((l) => l.startsWith("| `GET /health`"));
    expect(row).toBeDefined();
    expect(row).toContain("version");
  });
});
