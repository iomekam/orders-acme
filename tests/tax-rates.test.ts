import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { fakeClock, KEYS, startTestServer } from "./helpers.js";

const HEADER = "region,rate_bps,valid_from";
const csv = (...rows: string[]) => `${HEADER}\n${rows.join("\n")}\n`;

async function place(
  taxRates: string,
  region: string,
  opts: { clock?: string; quantity?: number } = {},
) {
  const t = await startTestServer({ taxRates, clock: fakeClock(opts.clock) });
  try {
    return await t.call(KEYS.alice, "POST", "/orders", {
      region,
      lines: [{ productId: "prod_1", quantity: opts.quantity ?? 1 }],
    });
  } finally {
    await t.close();
  }
}

describe("rates come from the tax-rate file", () => {
  it("prices a US order from the file", async () => {
    const res = await place(csv("US,700,2025-01-01"), "US", { quantity: 2 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ subtotalCents: 2598, taxCents: 182, totalCents: 2780 });
  });

  it("uses a fractional-percent rate, half-up", async () => {
    const res = await place(csv("MD,950,2022-01-01"), "MD");
    expect(res.status).toBe(201);
    expect(res.body.taxCents).toBe(123);
  });

  it("matches the order's region case-insensitively", async () => {
    const res = await place(csv("MD,950,2022-01-01"), "md");
    expect(res.status).toBe(201);
    expect(res.body.region).toBe("MD");
    expect(res.body.taxCents).toBe(123);
  });

  it("accepts a lower-case region in the file", async () => {
    const res = await place(csv("md,950,2022-01-01"), "MD");
    expect(res.status).toBe(201);
    expect(res.body.taxCents).toBe(123);
  });

  it("no longer uses the in-code EU rate", async () => {
    const res = await place(csv("US,700,2025-01-01"), "EU");
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: { code: "unknown_region", message: "unsupported region EU" },
    });
  });

  it("prefers the file's EU rate over the old in-code one", async () => {
    const res = await place(csv("EU,1900,2025-01-01"), "EU");
    expect(res.status).toBe(201);
    expect(res.body.taxCents).toBe(247);
  });
});

describe("rate chosen by valid_from", () => {
  const xa = ["XA,1000,2026-01-01", "XA,1500,2026-07-01"];

  it("uses the earlier row before the change", async () => {
    const res = await place(csv(...xa), "XA", { clock: "2026-06-01T12:00:00.000Z" });
    expect(res.status).toBe(201);
    expect(res.body.taxCents).toBe(130);
  });

  it("applies a row from 00:00 UTC on its date", async () => {
    const res = await place(csv(...xa), "XA", { clock: "2026-07-01T00:00:00.000Z" });
    expect(res.body.taxCents).toBe(195);
  });

  it("still uses the earlier row one millisecond before", async () => {
    const res = await place(csv(...xa), "XA", { clock: "2026-06-30T23:59:59.999Z" });
    expect(res.body.taxCents).toBe(130);
  });

  it("does not depend on row order", async () => {
    const res = await place(csv(...[...xa].reverse()), "XA", { clock: "2026-07-02T00:00:00.000Z" });
    expect(res.body.taxCents).toBe(195);
  });

  it("rejects a region whose only row is in the future", async () => {
    const res = await place(csv("XB,800,2027-01-01"), "XB");
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("unknown_region");
  });

  it("keeps an order's list tax at the rate in effect when it was created", async () => {
    const clock = fakeClock("2026-06-01T12:00:00.000Z");
    const t = await startTestServer({ taxRates: csv(...xa), clock });
    try {
      const created = await t.call(KEYS.alice, "POST", "/orders", {
        region: "XA",
        lines: [{ productId: "prod_1", quantity: 1 }],
      });
      expect(created.status).toBe(201);
      clock.set("2026-07-02T00:00:00.000Z");
      const list = await t.call(KEYS.alice, "GET", "/orders");
      const one = await t.call(KEYS.alice, "GET", `/orders/${created.body.id}`);
      expect(list.status).toBe(200);
      expect(list.body.items[0].taxCents).toBe(130);
      expect(one.body.taxCents).toBe(130);
      expect(list.body.items[0].taxCents).toBe(one.body.taxCents);
    } finally {
      await t.close();
    }
  });

  it("lists an order older than the region's first row at the earliest row", async () => {
    const t = await startTestServer({ taxRates: csv("US,700,2025-01-01") });
    try {
      const created = await t.call(KEYS.alice, "POST", "/orders", {
        region: "US",
        lines: [{ productId: "prod_1", quantity: 2 }],
      });
      expect(created.status).toBe(201);
      const state = JSON.parse(readFileSync(t.dataFile, "utf8"));
      state.orders[0].createdAt = "2024-06-01T00:00:00.000Z";
      state.orders[0].taxCents = 182;
      writeFileSync(t.dataFile, JSON.stringify(state));
      const list = await t.call(KEYS.alice, "GET", "/orders");
      expect(list.status).toBe(200);
      expect(list.body.items[0].taxCents).toBe(182);
    } finally {
      await t.close();
    }
  });
});

describe("the shipped data/tax-rates.csv", () => {
  const shipped = fileURLToPath(new URL("../data/tax-rates.csv", import.meta.url));

  it("starts, and taxes JP at 2000 (20%)", async () => {
    const dataFile = join(mkdtempSync(join(tmpdir(), "orders-api-")), "orders.json");
    const { server } = createApp({
      dataFile,
      taxRatesFile: shipped,
      clock: fakeClock(),
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = server.address() as import("node:net").AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/orders`, {
        method: "POST",
        headers: { "x-api-key": KEYS.alice, "content-type": "application/json" },
        body: JSON.stringify({ region: "JP", lines: [{ productId: "prod_1", quantity: 1 }] }),
      });
      expect(res.status).toBe(201);
      const body: any = await res.json();
      expect(body.taxCents).toBe(260);
      expect(body.totalCents).toBe(1559);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("settles the JP clash by value, not by row order", async () => {
    const res = await place(csv("JP,2100,2025-01-01", "JP,2000,2025-01-01"), "JP");
    expect(res.status).toBe(201);
    expect(res.body.taxCents).toBe(260);
  });

  it("settles it the other way round too", async () => {
    const res = await place(csv("JP,2000,2025-01-01", "JP,2100,2025-01-01"), "JP");
    expect(res.status).toBe(201);
    expect(res.body.taxCents).toBe(260);
  });
});
