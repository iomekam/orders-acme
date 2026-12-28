import { describe, expect, it } from "vitest";
import { parseTaxRates, TaxRatesFileError } from "../src/pricing/index.js";

const H = "region,rate_bps,valid_from\n";
const at = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("parseTaxRates", () => {
  it("tolerates BOM, spaces, CRLF and blank lines", () => {
    const r = parseTaxRates("﻿region,rate_bps,valid_from\r\n us , 700 , 2025-01-01 \r\n\r\n", "f");
    expect(r.rateForNewOrder("US", at("2025-01-01"))).toBe(700);
  });

  it("picks the row in effect, either row order", () => {
    const r = parseTaxRates(`${H}US,800,2026-01-01\nUS,700,2025-01-01\n`, "f");
    expect(r.rateForNewOrder("us", at("2025-12-31"))).toBe(700);
    expect(r.rateForNewOrder("US", at("2026-01-01"))).toBe(800);
    expect(() => r.rateForNewOrder("US", at("2024-12-31"))).toThrow(/unsupported region/);
    expect(r.rateForExistingOrder("US", "2024-01-01T00:00:00.000Z")).toBe(700);
  });

  it("reports clashes with physical line numbers on the folded region", () => {
    expect(() => parseTaxRates(`${H}xc,2000,2025-01-01\nXC,2100,2025-01-01\n`, "f")).toThrow(
      /lines 2 and 3.*XC/,
    );
  });

  it("settles only the JP 2025-01-01 2000/2100 clash", () => {
    const ok = parseTaxRates(`${H}JP,2100,2025-01-01\nJP,2000,2025-01-01\n`, "f");
    expect(ok.rateForNewOrder("JP", at("2025-06-01"))).toBe(2000);
    expect(() => parseTaxRates(`${H}JP,2000,2025-01-01\nJP,2100,2025-01-01\nJP,2200,2025-01-01\n`, "f")).toThrow(/JP/);
    expect(() => parseTaxRates(`${H}JP,2000,2026-01-01\nJP,2100,2026-01-01\n`, "f")).toThrow(/JP/);
  });

  it("lists every problem", () => {
    try {
      parseTaxRates("bad\nUS,700\n,1,2025-01-01\nUS,7.5,2025-02-30\n", "f");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TaxRatesFileError);
      const m = (e as Error).message;
      for (const n of [1, 2, 3, 4]) expect(m).toMatch(new RegExp(`line ${n}\\b`));
    }
  });

  it("refuses a file with no rates; accepts identical duplicates", () => {
    expect(() => parseTaxRates(H, "f")).toThrow(/no rates/);
    expect(() => parseTaxRates(`${H}US,700,2025-01-01\nUS,700,2025-01-01\n`, "f")).not.toThrow();
  });
});
