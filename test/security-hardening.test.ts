/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * 0.4.4 hardening: where the key may go (papi only, https, no path tricks), ids encoded into paths,
 * secret-key admin reads kept out of Next's shared Data Cache, the server-only entry and its browser
 * stub, and the revalidate handler's secret check.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ROOT, loadV2, recorder } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

const SK = "sk_live_" + "s".repeat(40);
const PK = "pk_live_" + "p".repeat(32);

describe("the key only goes to papi", () => {
  it("refuses another host, before anything is sent", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    const err = await d._fetch("https://evil.example/collect").catch((e: any) => e);
    expect(err.name).toBe("DashApiError");
    expect(err.code).toBe("foreign_host");
    expect(err.message).not.toContain(SK);
    expect(calls).toHaveLength(0);
  });

  it("refuses protocol-relative URLs and URLs with credentials in them", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    expect((await d._fetch("//evil.example/x").catch((e: any) => e)).code).toBe("foreign_host");
    expect((await d._fetch("https://u:p@papi.dashfordevs.com/api/storefront/ping").catch((e: any) => e)).code).toBe("foreign_host");
    expect(calls).toHaveLength(0);
  });

  it("refuses plain http except to this machine", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    const err = await d._fetch("http://papi.dashfordevs.com/api/storefront/ping").catch((e: any) => e);
    expect(err.code).toBe("insecure_url");
    expect(calls).toHaveLength(0);
    const local = new V2.DashClient({ apiKey: SK, baseURL: "http://localhost:8000", fetch: fetchMock });
    await local.ping();
    expect(calls[0].url).toBe("http://localhost:8000/api/storefront/ping");
  });

  it("still sends to papi and to the old api host older storefronts name", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: PK, fetch: fetchMock });
    await d._fetch(`${d.baseURL}/api/storefront/global`);
    await d._fetch("https://api.dashfordevs.com/api/storefront/global");
    expect(calls.map((c) => c.url)).toEqual([
      "https://papi.dashfordevs.com/api/storefront/global",
      "https://api.dashfordevs.com/api/storefront/global",
    ]);
  });

  it.each([
    "/api/storefront/products/../admin/customers",
    "/api/storefront/products/%2e%2e/admin/customers",
    "/api/storefront/products/..%2F..%2Fadmin/customers",
    "/api/storefront/./ping",
  ])("refuses dot segments: %s", async (p) => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    const err = await d._fetch(`${d.baseURL}${p}`).catch((e: any) => e);
    expect(err.code).toBe("invalid_path");
    expect(calls).toHaveLength(0);
  });

  it("a nested media folder name still works (an encoded slash without dots)", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: PK, fetch: fetchMock });
    await d.media.getFolder("site/hero");
    expect(calls[0].url).toBe("https://papi.dashfordevs.com/api/storefront/media/folder/site%2Fhero");
  });
});

describe("ids are encoded into paths", () => {
  it("an admin id cannot reach another route", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    await d.admin.getProduct("abc?delete=1#x");
    expect(calls[0].url).toBe("https://papi.dashfordevs.com/api/storefront/admin/products/abc%3Fdelete%3D1%23x");
    const err = await d.admin.getOrder("../../customers").catch((e: any) => e);
    expect(err.code).toBe("invalid_path");
    expect(calls).toHaveLength(1);
  });

  it("a customer's order and address ids are encoded", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: PK, fetch: fetchMock });
    d.auth.setToken("tok");
    await d.auth.getOrder("ord 1/2");
    await d.auth.deleteAddress("addr?x");
    expect(calls[0].url).toBe("https://papi.dashfordevs.com/api/storefront/auth/orders/ord%201%2F2");
    expect(calls[1].url).toBe("https://papi.dashfordevs.com/api/storefront/auth/addresses/addr%3Fx");
  });

  it("plain ids are sent unchanged", async () => {
    const { calls, fetchMock } = recorder();
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    await d.admin.getProduct("prod__AbC-12_x");
    expect(calls[0].url).toBe("https://papi.dashfordevs.com/api/storefront/admin/products/prod__AbC-12_x");
  });
});

describe("secret-key admin reads stay out of Next's Data Cache", () => {
  it("admin GETs in a production build carry no `next` cache options; catalog reads still do", async () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const seen: any[] = [];
      const fetchMock = vi.fn(async (_u: string, init: any) => {
        seen.push(init);
        return new Response("{}", { status: 200 });
      });
      const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
      await d.admin.listCustomers();
      await d.products.list();
      expect(seen[0].next).toBeUndefined();
      expect(seen[1].next).toEqual({ revalidate: 60, tags: ["dash4devs"] });
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});

describe("dash4devs/server", () => {
  const load = () => import(pathToFileURL(path.join(ROOT, "dist/server/index.js")).href);
  afterEach(() => {
    delete process.env.DFD_SECRET_KEY;
    delete process.env.DEVDASH_SECRET_KEY;
  });

  it("builds a secret-key client from the environment", async () => {
    process.env.DEVDASH_SECRET_KEY = SK;
    const { createServerClient } = await load();
    const d = createServerClient();
    expect(d.apiKey).toBe(SK);
    expect(d.admin).toBeTruthy();
  });

  it("refuses a missing key and a public key, without echoing it", async () => {
    const { createServerClient } = await load();
    expect(() => createServerClient()).toThrow(/no secret key/);
    let message = "";
    try {
      createServerClient({ apiKey: PK });
    } catch (e: any) {
      message = e.message;
    }
    expect(message).toMatch(/SECRET key/);
    expect(message).not.toContain(PK);
  });

  it("the browser build refuses to load", async () => {
    await expect(import(pathToFileURL(path.join(ROOT, "dist/server/browser.js")).href)).rejects.toThrow(/server-only/);
  });

  it("package.json sends browser bundles to the stub and servers to the real entry", async () => {
    const pkg = (await import(pathToFileURL(path.join(ROOT, "package.json")).href, { with: { type: "json" } })).default;
    const entry = pkg.exports["./server"];
    const keys = Object.keys(entry);
    expect(entry.browser).toBe("./dist/server/browser.js");
    for (const server of ["react-server", "edge-light", "worker", "node"]) {
      expect(entry[server]).toBe("./dist/server/index.js");
      expect(keys.indexOf(server)).toBeLessThan(keys.indexOf("browser"));
    }
    expect(keys.indexOf("browser")).toBeLessThan(keys.indexOf("import"));
  });
});

describe("createRevalidateHandler", () => {
  it("refuses a wrong secret, a non-string secret and keeps the lists bounded", async () => {
    const POST = V2.createRevalidateHandler({ secret: "s3cret-value" });
    const call = (body: unknown) =>
      POST(new Request("https://site.example/api/revalidate", { method: "POST", body: JSON.stringify(body) }));
    expect((await call({ secret: "s3cret-valuf", paths: ["/"] })).status).toBe(401);
    expect((await call({ secret: ["s3cret-value"], paths: ["/"] })).status).toBe(401);
    expect((await call({ secret: "s3cret-value", paths: [1, 2] })).status).toBe(400);
    expect((await call({ secret: "s3cret-value", paths: ["/a"] })).status).toBe(200);
  });
});
