import { readFileSync, writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEYS, startTestServer, type TestServer } from "./helpers.js";

const order = { region: "US", lines: [{ productId: "prod_1", quantity: 1 }] };

const rows = (pending: number, paid: number, cancelled: number) => ({
  items: [
    { status: "pending", count: pending },
    { status: "paid", count: paid },
    { status: "cancelled", count: cancelled },
  ],
});

describe("GET /reports/orders", () => {
  let t: TestServer;
  beforeEach(async () => {
    t = await startTestServer();
  });
  afterEach(() => t.close());

  const create = async (key: string): Promise<string> => {
    const res = await t.call(key, "POST", "/orders", order);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  it("shows three zero rows when there are no orders", async () => {
    const res = await t.call(KEYS.admin, "GET", "/reports/orders");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(rows(0, 0, 0));
  });

  it("counts orders of all accounts per status", async () => {
    const a1 = await create(KEYS.alice);
    await create(KEYS.alice);
    await create(KEYS.alice);
    const b1 = await create(KEYS.bob);
    expect((await t.call(KEYS.alice, "POST", `/orders/${a1}/pay`)).status).toBe(200);
    expect((await t.call(KEYS.bob, "POST", `/orders/${b1}/cancel`)).status).toBe(200);
    const res = await t.call(KEYS.admin, "GET", "/reports/orders");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(rows(2, 1, 1));
  });

  it("keeps the row order when only one status has orders", async () => {
    for (let i = 0; i < 2; i++) {
      const id = await create(KEYS.alice);
      expect((await t.call(KEYS.alice, "POST", `/orders/${id}/pay`)).status).toBe(200);
    }
    const res = await t.call(KEYS.admin, "GET", "/reports/orders");
    expect(res.body).toEqual(rows(0, 2, 0));
  });

  it("hides the report from customers", async () => {
    const res = await t.call(KEYS.alice, "GET", "/reports/orders");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: "not_found", message: "not found" } });
  });

  it("requires an API key", async () => {
    const res = await t.call(undefined, "GET", "/reports/orders");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("ignores query parameters", async () => {
    const id = await create(KEYS.alice);
    await create(KEYS.alice);
    await t.call(KEYS.alice, "POST", `/orders/${id}/pay`);
    const plain = await t.call(KEYS.admin, "GET", "/reports/orders");
    const filtered = await t.call(KEYS.admin, "GET", "/reports/orders?status=paid&limit=1");
    expect(filtered.status).toBe(200);
    expect(filtered.body).toEqual(plain.body);
    expect(filtered.body.items).toHaveLength(3);
  });

  it("counts an order id once, by its first record", async () => {
    const id = await create(KEYS.alice);
    await t.call(KEYS.alice, "POST", `/orders/${id}/pay`);
    const state = JSON.parse(readFileSync(t.dataFile, "utf8"));
    state.orders.push({ ...state.orders[0], status: "pending" });
    writeFileSync(t.dataFile, JSON.stringify(state));
    const res = await t.call(KEYS.admin, "GET", "/reports/orders");
    expect(res.body).toEqual(rows(0, 1, 0));
  });

  it("changes no data and adds no event", async () => {
    await create(KEYS.alice);
    const before = readFileSync(t.dataFile, "utf8");
    const outboxBefore = JSON.parse(before).outbox.length;
    await t.call(KEYS.admin, "GET", "/reports/orders");
    const after = readFileSync(t.dataFile, "utf8");
    expect(after).toBe(before);
    expect(JSON.parse(after).outbox).toHaveLength(outboxBefore);
  });
});
