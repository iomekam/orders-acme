import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { KEYS, startTestServer, writeTaxRatesFile } from "./helpers.js";

const HEADER = "region,rate_bps,valid_from";

function create(text: string) {
  const dataFile = join(mkdtempSync(join(tmpdir(), "orders-api-")), "orders.json");
  return () => createApp({ dataFile, taxRatesFile: writeTaxRatesFile(text) });
}

function message(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("expected app creation to throw");
}

async function usTax(taxRates: string): Promise<number> {
  const t = await startTestServer({ taxRates });
  try {
    const res = await t.call(KEYS.alice, "POST", "/orders", {
      region: "US",
      lines: [{ productId: "prod_1", quantity: 2 }],
    });
    expect(res.status).toBe(201);
    return res.body.taxCents;
  } finally {
    await t.close();
  }
}

describe("tax-rate file checked at startup", () => {
  it("throws naming a missing path", () => {
    const path = join(mkdtempSync(join(tmpdir(), "orders-api-")), "nope.csv");
    const dataFile = join(mkdtempSync(join(tmpdir(), "orders-api-")), "orders.json");
    expect(() => createApp({ dataFile, taxRatesFile: path })).toThrow(path);
  });

  it("names region and both lines for a clash", () => {
    const msg = message(create(`${HEADER}\nXC,2000,2025-01-01\nXC,2100,2025-01-01\n`));
    expect(msg).toContain("XC");
    expect(msg).toContain("lines 2 and 3");
  });

  it("finds a clash after case folding", () => {
    expect(message(create(`${HEADER}\nxc,2000,2025-01-01\nXC,2100,2025-01-01\n`))).toContain("XC");
  });

  it("refuses a third JP rate", () => {
    const text = `${HEADER}\nJP,2000,2025-01-01\nJP,2100,2025-01-01\nJP,2200,2025-01-01\n`;
    expect(message(create(text))).toContain("JP");
  });

  it("refuses the JP pair on another valid_from", () => {
    const text = `${HEADER}\nJP,2000,2026-01-01\nJP,2100,2026-01-01\n`;
    expect(message(create(text))).toContain("JP");
  });

  it("names line 1 for a wrong header", () => {
    expect(message(create("region,rate,valid_from\nUS,700,2025-01-01\n"))).toMatch(/line 1\b/);
  });

  it.each([
    ["two fields", "US,700"],
    ["four fields", "US,700,2025-01-01,x"],
    ["empty region", ",700,2025-01-01"],
  ])("names the row's line for %s", (_n, row) => {
    expect(message(create(`${HEADER}\nUS,700,2025-01-01\n${row}\n`))).toMatch(/line 3\b/);
  });

  it.each(["7.5", "-1", "abc", "", "1e3"])("names the line for rate_bps %j", (rate) => {
    expect(message(create(`${HEADER}\nUS,${rate},2025-01-01\n`))).toMatch(/line 2\b/);
  });

  it.each(["2025-13-01", "2025-02-30", "2025/01/01", "20250101", ""])(
    "names the line for valid_from %j",
    (date) => {
      expect(message(create(`${HEADER}\nUS,700,${date}\n`))).toMatch(/line 2\b/);
    },
  );

  it("refuses a file with only the header", () => {
    expect(message(create(`${HEADER}\n`))).toMatch(/no rates/);
  });

  it("accepts identical duplicate rows", async () => {
    expect(await usTax(`${HEADER}\nUS,700,2025-01-01\nUS,700,2025-01-01\n`)).toBe(182);
  });

  it("accepts spaces, blank lines and CRLF", async () => {
    expect(await usTax(`${HEADER}\r\n US , 700 , 2025-01-01 \r\n\r\n`)).toBe(182);
  });
});
