import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyState } from "../src/storage/index.js";
import { releaseStock, reserveStock, setOnHand } from "../src/inventory/index.js";
import { KEYS, startTestServer, type TestServer } from "./helpers.js";

describe("stock functions", () => {
  const state = () => {
    const s = emptyState();
    s.products.push({ id: "p", sku: "P", name: "P", priceCents: 1, discontinued: false, createdAt: "" });
    s.stock["p"] = { productId: "p", onHand: 5, reserved: 0 };
    return s;
  };

  it("reserves and releases", () => {
    const s = state();
    reserveStock(s, [{ productId: "p", quantity: 3 }]);
    expect(s.stock["p"]?.reserved).toBe(3);
    releaseStock(s, [{ productId: "p", quantity: 3 }]);
    expect(s.stock["p"]?.reserved).toBe(0);
  });

  it("refuses to over-reserve and changes nothing", () => {
    const s = state();
    expect(() =>
      reserveStock(s, [
        { productId: "p", quantity: 2 },
        { productId: "p", quantity: 4 },
      ]),
    ).toThrow(/available/);
    expect(s.stock["p"]?.reserved).toBe(0);
  });

  it("will not set on-hand below what is reserved", () => {
    const s = state();
    reserveStock(s, [{ productId: "p", quantity: 4 }]);
    expect(() => setOnHand(s, "p", 3)).toThrow(/reserved/);
  });
});

describe("stock endpoints", () => {
  let t: TestServer;
  beforeEach(async () => {
    t = await startTestServer();
  });
  afterEach(() => t.close());

  it("reports on-hand quantity for every product, admin only", async () => {
    const res = await t.call(KEYS.admin, "GET", "/reports/stock");
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(5);
    expect(res.body.items[0]).toEqual({ productId: "prod_1", sku: "MUG-01", name: "Ceramic mug", onHand: 100 });
    const denied = await t.call(KEYS.alice, "GET", "/reports/stock");
    expect(denied.status).toBe(404);
  });

  it("lets an admin set on-hand and shows reservations", async () => {
    await t.call(KEYS.alice, "POST", "/orders", { region: "US", lines: [{ productId: "prod_1", quantity: 4 }] });
    const res = await t.call(KEYS.admin, "POST", "/products/prod_1/stock", { onHand: 50 });
    expect(res.body).toEqual({ productId: "prod_1", onHand: 50, reserved: 4, available: 46 });
  });

  it("rejects a negative on-hand", async () => {
    const res = await t.call(KEYS.admin, "POST", "/products/prod_1/stock", { onHand: -1 });
    expect(res.status).toBe(422);
  });
});

describe("stock report lowOnly", () => {
  let t: TestServer;
  beforeEach(async () => {
    t = await startTestServer();
  });
  afterEach(() => t.close());

  const setStock = (id: string, onHand: number) =>
    t.call(KEYS.admin, "POST", `/products/${id}/stock`, { onHand });
  const ids = (res: { body: any }) => res.body.items.map((r: { productId: string }) => r.productId);
  const errorEnvelope = { error: { code: "validation_failed", message: expect.any(String) } };

  it("lists only products with on-hand below 5, with the unfiltered rows and order", async () => {
    await setStock("prod_1", 4);
    await setStock("prod_2", 5);
    await setStock("prod_3", 0);
    const low = await t.call(KEYS.admin, "GET", "/reports/stock?lowOnly=true");
    const all = await t.call(KEYS.admin, "GET", "/reports/stock");
    expect(low.status).toBe(200);
    expect(ids(low)).toEqual(["prod_1", "prod_3"]);
    expect(low.body.items).toEqual(all.body.items.filter((r: any) => r.productId === "prod_1" || r.productId === "prod_3"));
    expect(low.body.items[0]).toEqual({ productId: "prod_1", sku: "MUG-01", name: "Ceramic mug", onHand: 4 });
  });

  it("judges by on-hand only, ignoring reserved", async () => {
    await setStock("prod_3", 10);
    await t.call(KEYS.alice, "POST", "/orders", { region: "US", lines: [{ productId: "prod_3", quantity: 8 }] });
    await setStock("prod_1", 3);
    const res = await t.call(KEYS.admin, "GET", "/reports/stock?lowOnly=true");
    expect(ids(res)).toEqual(["prod_1"]);
    expect(res.body.items[0].onHand).toBe(3);
  });

  it("lists a product with no stock record with onHand 0", async () => {
    const created = await t.call(KEYS.admin, "POST", "/products", { sku: "NEW-01", name: "New thing", priceCents: 100 });
    const id = created.body.id;
    const state = JSON.parse(readFileSync(t.dataFile, "utf8"));
    delete state.stock[id];
    writeFileSync(t.dataFile, JSON.stringify(state));
    const res = await t.call(KEYS.admin, "GET", "/reports/stock?lowOnly=true");
    expect(res.body.items).toEqual([{ productId: id, sku: "NEW-01", name: "New thing", onHand: 0 }]);
  });

  it("includes a discontinued product that is low", async () => {
    await setStock("prod_5", 3);
    const res = await t.call(KEYS.admin, "GET", "/reports/stock?lowOnly=true");
    expect(ids(res)).toEqual(["prod_5"]);
  });

  it("returns an empty list when nothing is low", async () => {
    const res = await t.call(KEYS.admin, "GET", "/reports/stock?lowOnly=true");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });

  it("treats lowOnly=false like no parameter", async () => {
    const all = await t.call(KEYS.admin, "GET", "/reports/stock");
    const off = await t.call(KEYS.admin, "GET", "/reports/stock?lowOnly=false");
    expect(off.status).toBe(200);
    expect(off.body).toEqual(all.body);
    expect(off.body.items).toHaveLength(5);
  });

  it("rejects any other lowOnly value with 422", async () => {
    for (const v of ["yes", "1", "TRUE", ""]) {
      const res = await t.call(KEYS.admin, "GET", `/reports/stock?lowOnly=${v}`);
      expect(res.status).toBe(422);
      expect(res.body).toEqual(errorEnvelope);
    }
  });

  it("answers 404 to a non-admin, whatever lowOnly is", async () => {
    expect((await t.call(KEYS.alice, "GET", "/reports/stock?lowOnly=true")).status).toBe(404);
    expect((await t.call(KEYS.alice, "GET", "/reports/stock?lowOnly=yes")).status).toBe(404);
  });
});
