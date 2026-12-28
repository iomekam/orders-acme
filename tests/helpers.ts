import { mkdtempSync, rmSync } from "node:fs";
import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.js";
import { createApp as createAppWithRates } from "../src/app.js";
import type { WebhookTransport } from "../src/events/index.js";

export const KEYS = {
  alice: "key-alice",
  bob: "key-bob",
  admin: "key-admin",
} as const;

export interface FakeClock {
  (): Date;
  advance(ms: number): void;
  set(iso: string): void;
}

export function fakeClock(startIso = "2026-06-01T12:00:00.000Z"): FakeClock {
  let now = Date.parse(startIso);
  const clock = (() => new Date(now)) as FakeClock;
  clock.advance = (ms) => {
    now += ms;
  };
  clock.set = (iso) => {
    now = Date.parse(iso);
  };
  return clock;
}

export const DEFAULT_TAX_RATES = "region,rate_bps,valid_from\nUS,700,2025-01-01\nEU,2000,2025-01-01\n";

/** Writes CSV text to a new temp file and returns its path. */
export function writeTaxRatesFile(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "orders-api-tax-"));
  const path = join(dir, "tax-rates.csv");
  writeFileSync(path, text);
  return path;
}

export interface CallOptions {
  /** Extra request headers. */
  headers?: Record<string, string>;
  /** Sent as the request body as is, instead of JSON-encoding `body`. */
  rawBody?: string;
}

export interface TestServer {
  baseUrl: string;
  dataFile: string;
  clock: FakeClock;
  dispatcher: ReturnType<typeof createApp>["dispatcher"];
  call(
    key: string | undefined,
    method: string,
    path: string,
    body?: unknown,
    opts?: CallOptions,
  ): Promise<{ status: number; body: any; headers: Headers }>;
  close(): Promise<void>;
}

export interface TaxRatesOptions {
  /** Tax-rate CSV text; defaults to US 700 and EU 2000. */
  taxRates?: string;
  /** Path of an existing tax-rate file, used as is instead of `taxRates`. */
  taxRatesFile?: string;
}

export function startTestServer(
  opts?: { transport?: WebhookTransport; clock?: FakeClock } & TaxRatesOptions,
): Promise<TestServer>;
export async function startTestServer(
  opts: { transport?: WebhookTransport; clock?: FakeClock } = {},
): Promise<TestServer> {
  const dir = mkdtempSync(join(tmpdir(), "orders-api-"));
  const dataFile = join(dir, "orders.json");
  const clock = opts.clock ?? fakeClock();
  const rates = opts as TaxRatesOptions;
  const taxRatesFile = rates.taxRatesFile ?? join(dir, "tax-rates.csv");
  if (rates.taxRatesFile === undefined) {
    writeFileSync(taxRatesFile, rates.taxRates ?? DEFAULT_TAX_RATES);
  }
  const createApp = (o: Parameters<typeof createAppWithRates>[0]) =>
    createAppWithRates({ ...o, taxRatesFile });
  const { server, dispatcher } = createApp({ dataFile, clock, transport: opts.transport });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    baseUrl,
    dataFile,
    clock,
    dispatcher,
    async call(key, method, path, body, callOpts = {}) {
      const headers: Record<string, string> = {};
      if (key !== undefined) headers["x-api-key"] = key;
      if (body !== undefined || callOpts.rawBody !== undefined) {
        headers["content-type"] = "application/json";
      }
      Object.assign(headers, callOpts.headers);
      const res = await fetch(baseUrl + path, {
        method,
        headers,
        body: callOpts.rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
      });
      const text = await res.text();
      const out = { status: res.status, body: text === "" ? undefined : JSON.parse(text) };
      // Non-enumerable, so existing `expect(res).toEqual({ status, body })` checks keep passing.
      Object.defineProperty(out, "headers", { value: res.headers });
      return out as typeof out & { headers: Headers };
    },
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
