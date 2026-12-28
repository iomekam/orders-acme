import { writeFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEYS, startTestServer, type TestServer } from "./helpers.js";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RID = "x-request-id";
const withId = (id: string) => ({ headers: { "X-Request-Id": id } });

describe("X-Request-Id", () => {
  let t: TestServer;
  beforeEach(async () => {
    t = await startTestServer();
  });
  afterEach(() => t.close());

  it("echoes a valid request id", async () => {
    const res = await t.call(undefined, "GET", "/health", undefined, withId("abc-123"));
    expect(res.status).toBe(200);
    expect(res.headers.get(RID)).toBe("abc-123");
  });

  it("generates a UUID v4 when the header is missing", async () => {
    const res = await t.call(undefined, "GET", "/health");
    expect(res.headers.get(RID)).toMatch(UUID_V4);
  });

  it("generates a different id for each request", async () => {
    const a = await t.call(undefined, "GET", "/health");
    const b = await t.call(undefined, "GET", "/health");
    expect(a.headers.get(RID)).not.toBe(b.headers.get(RID));
  });

  it("echoes an id of exactly 128 characters", async () => {
    const id = "a".repeat(128);
    const res = await t.call(undefined, "GET", "/health", undefined, withId(id));
    expect(res.headers.get(RID)).toBe(id);
  });

  it("replaces an id of 129 characters", async () => {
    const id = "a".repeat(129);
    const res = await t.call(undefined, "GET", "/health", undefined, withId(id));
    expect(res.headers.get(RID)).toMatch(UUID_V4);
  });

  it("replaces an id that contains a space", async () => {
    const res = await t.call(undefined, "GET", "/health", undefined, withId("a b"));
    expect(res.headers.get(RID)).toMatch(UUID_V4);
  });

  it("replaces an empty id", async () => {
    const res = await t.call(undefined, "GET", "/health", undefined, withId(""));
    expect(res.headers.get(RID)).toMatch(UUID_V4);
  });

  it("echoes every visible ASCII character", async () => {
    let id = "";
    for (let c = 0x21; c <= 0x7e; c++) id += String.fromCharCode(c);
    const res = await t.call(undefined, "GET", "/health", undefined, withId(id));
    expect(res.headers.get(RID)).toBe(id);
  });

  it("is set on an unknown route", async () => {
    const res = await t.call(undefined, "GET", "/no-such-route", undefined, withId("r-404"));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: "not_found", message: "no such route" } });
    expect(res.headers.get(RID)).toBe("r-404");
  });

  it("is set on a 401", async () => {
    const res = await t.call(undefined, "GET", "/orders", undefined, withId("r-401"));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
    expect(res.headers.get(RID)).toBe("r-401");
  });

  it("is set on a 422", async () => {
    const res = await t.call(KEYS.alice, "POST", "/orders", { region: "US", lines: [] }, withId("r-422"));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("validation_failed");
    expect(res.headers.get(RID)).toBe("r-422");
  });

  it("is set on a 400 for invalid JSON", async () => {
    const res = await t.call(KEYS.alice, "POST", "/orders", undefined, {
      rawBody: "{not json",
      headers: { "X-Request-Id": "r-400" },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_json");
    expect(res.headers.get(RID)).toBe("r-400");
  });

  it("is set on a hidden admin-only route", async () => {
    const res = await t.call(KEYS.alice, "GET", "/reports/orders", undefined, withId("r-hidden"));
    expect(res.status).toBe(404);
    expect(res.headers.get(RID)).toBe("r-hidden");
  });

  it("is set on a 201", async () => {
    const res = await t.call(
      KEYS.alice,
      "POST",
      "/orders",
      { region: "US", lines: [{ productId: "prod_1", quantity: 1 }] },
      withId("r-201"),
    );
    expect(res.status).toBe(201);
    expect(res.headers.get(RID)).toBe("r-201");
  });

  it("is set on a 500 from an unexpected error", async () => {
    writeFileSync(t.dataFile, "{corrupt");
    const res = await t.call(KEYS.alice, "GET", "/orders");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: "internal_error", message: "internal server error" } });
    expect(res.headers.get(RID)).toBeTruthy();
  });
});
