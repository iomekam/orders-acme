import { readFileSync } from "node:fs";
import { unprocessable } from "../http/index.js";

/**
 * Clashes the ticket owner settled at the plan gate of ACM-2 (2026-12-28).
 * Only this exact set of rates for this region and date is resolved; any
 * other disagreement in the file still refuses start.
 */
const SETTLED_RATE_CLASHES: readonly {
  region: string;
  validFrom: string;
  rates: readonly number[];
  use: number;
}[] = [{ region: "JP", validFrom: "2025-01-01", rates: [2000, 2100], use: 2000 }];

interface Row {
  validFromMs: number;
  rateBps: number;
}

export class TaxRatesFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaxRatesFileError";
  }
}

function unknownRegion(region: string): Error {
  return unprocessable("unknown_region", `unsupported region ${region}`);
}

/** Tax rates in basis points per region, each with the date it starts to apply. */
export class TaxRates {
  private readonly byRegion: Map<string, Row[]>;

  constructor(byRegion: Map<string, Row[]>) {
    this.byRegion = new Map(
      [...byRegion].map(([k, rows]) => [k, [...rows].sort((a, b) => a.validFromMs - b.validFromMs)]),
    );
  }

  private rowsFor(region: string): Row[] {
    const rows = this.byRegion.get(region.toUpperCase());
    if (rows === undefined || rows.length === 0) throw unknownRegion(region);
    return rows;
  }

  private inEffect(rows: Row[], t: number): Row | undefined {
    let found: Row | undefined;
    for (const row of rows) if (row.validFromMs <= t) found = row;
    return found;
  }

  rateForNewOrder(region: string, at: Date): number {
    const row = this.inEffect(this.rowsFor(region), at.getTime());
    if (row === undefined) throw unknownRegion(region);
    return row.rateBps;
  }

  rateForExistingOrder(region: string, createdAt: string): number {
    const rows = this.rowsFor(region);
    const t = Date.parse(createdAt);
    const row = Number.isNaN(t) ? undefined : this.inEffect(rows, t);
    return (row ?? rows[0]!).rateBps;
  }
}

const HEADER = ["region", "rate_bps", "valid_from"];

function parseDate(s: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const [y, m, d] = s.split("-").map(Number) as [number, number, number];
  const ms = Date.UTC(y, m - 1, d);
  return new Date(ms).toISOString().startsWith(s) ? ms : undefined;
}

export function parseTaxRates(text: string, source: string): TaxRates {
  const problems: string[] = [];
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  const lines = body.split(/\r?\n/);

  const header = (lines[0] ?? "").split(",").map((f) => f.trim());
  if (header.length !== 3 || header.some((f, i) => f !== HEADER[i])) {
    problems.push(`line 1: header must be "${HEADER.join(",")}"`);
  }

  interface Parsed {
    line: number;
    region: string;
    validFrom: string;
    validFromMs: number;
    rateBps: number;
  }
  const parsed: Parsed[] = [];
  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim() === "") continue;
    const n = i + 1;
    const f = raw.split(",").map((x) => x.trim());
    if (f.length !== 3) {
      problems.push(`line ${n}: expected 3 fields, found ${f.length}`);
      continue;
    }
    const [region, rate, from] = f as [string, string, string];
    const errs: string[] = [];
    if (region === "") errs.push("region is empty");
    const rateBps = /^[0-9]+$/.test(rate) ? Number(rate) : NaN;
    if (!Number.isSafeInteger(rateBps)) errs.push(`rate_bps "${rate}" is not a non-negative integer`);
    const validFromMs = parseDate(from);
    if (validFromMs === undefined) errs.push(`valid_from "${from}" is not a YYYY-MM-DD date`);
    if (errs.length > 0 || validFromMs === undefined) {
      problems.push(`line ${n}: ${errs.join("; ")}`);
      continue;
    }
    parsed.push({ line: n, region: region.toUpperCase(), validFrom: from, validFromMs, rateBps });
  }

  const groups = new Map<string, Parsed[]>();
  for (const p of parsed) {
    const key = `${p.region}|${p.validFrom}`;
    const g = groups.get(key);
    if (g) g.push(p);
    else groups.set(key, [p]);
  }

  const byRegion = new Map<string, Row[]>();
  for (const g of groups.values()) {
    const first = g[0]!;
    const rates = [...new Set(g.map((p) => p.rateBps))].sort((a, b) => a - b);
    let rateBps = first.rateBps;
    if (rates.length > 1) {
      const settled = SETTLED_RATE_CLASHES.find(
        (s) =>
          s.region === first.region &&
          s.validFrom === first.validFrom &&
          s.rates.length === rates.length &&
          s.rates.every((r, i) => r === rates[i]),
      );
      if (settled) rateBps = settled.use;
      else {
        for (const p of g) {
          if (p.rateBps === first.rateBps) continue;
          problems.push(
            `lines ${first.line} and ${p.line}: region ${first.region} has two rates for valid_from ${first.validFrom} (${first.rateBps} and ${p.rateBps})`,
          );
        }
        continue;
      }
    }
    const rows = byRegion.get(first.region) ?? [];
    rows.push({ validFromMs: first.validFromMs, rateBps });
    byRegion.set(first.region, rows);
  }

  if (parsed.length === 0 && problems.length === 0) {
    problems.push("no rates: the file has no data rows");
  }
  if (problems.length > 0) {
    throw new TaxRatesFileError(`invalid tax rates file ${source}:\n${problems.join("\n")}`);
  }
  return new TaxRates(byRegion);
}

export function loadTaxRates(path: string): TaxRates {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new TaxRatesFileError(`cannot read tax rates file ${path}: ${(e as Error).message}`);
  }
  return parseTaxRates(text, path);
}
