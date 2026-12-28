import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KEYS, startTestServer, type TestServer } from "./helpers.js";

const pkgVersion = (
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }
).version;

let t: TestServer;
beforeAll(async () => {
  t = await startTestServer();
});
afterAll(() => t.close());

describe("authentication", () => {
  it("rejects a missing key", async () => {
    const res = await t.call(undefined, "GET", "/products");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: "unauthorized", message: expect.any(String) } });
  });

  it("rejects an unknown key", async () => {
    const res = await t.call("nope", "GET", "/products");
    expect(res.status).toBe(401);
  });

  it("accepts a valid key", async () => {
    const res = await t.call(KEYS.bob, "GET", "/products");
    expect(res.status).toBe(200);
  });

  it("answers unknown routes with a 404 envelope", async () => {
    const res = await t.call(KEYS.bob, "GET", "/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("rejects malformed JSON with a 400 envelope", async () => {
    const res = await fetch(`${t.baseUrl}/orders`, {
      method: "POST",
      headers: { "x-api-key": KEYS.alice, "content-type": "application/json" },
      body: "{oops",
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_json");
  });
});

describe("GET /health", () => {
  it("serves /health without a key", async () => {
    const res = await t.call(undefined, "GET", "/health");
    expect(res).toEqual({ status: 200, body: { status: "ok", version: pkgVersion } });
  });

  it("has exactly the keys status and version", async () => {
    const res = await t.call(undefined, "GET", "/health");
    expect(Object.keys(res.body).sort()).toEqual(["status", "version"]);
  });

  it("reports the package.json version as a plain string", async () => {
    const res = await t.call(undefined, "GET", "/health");
    expect(typeof res.body.version).toBe("string");
    expect(res.body.version).toBe(pkgVersion);
  });

  it("returns the same body with a valid key", async () => {
    const anon = await t.call(undefined, "GET", "/health");
    const res = await t.call(KEYS.bob, "GET", "/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(anon.body);
  });

  it("returns the same body with an unknown key", async () => {
    const anon = await t.call(undefined, "GET", "/health");
    const res = await t.call("nope", "GET", "/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(anon.body);
  });
});

describe("GET /me", () => {
  it("returns the caller's account and role", async () => {
    const res = await t.call(KEYS.admin, "GET", "/me");
    expect(res.body).toEqual({ accountId: "acct-admin", role: "admin" });
  });
});
