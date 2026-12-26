/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * 0.7.0: several websites in one organization. `website` (or NEXT_PUBLIC_DFD_WEBSITE) goes on the reads whose
 * answer depends on it and on every asset CDN call of the CLI, and nowhere else. Unset, every request is the
 * one 0.4.6 sent.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PAPI, ROOT, loadV2, recorder } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});
afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.NEXT_PUBLIC_DFD_WEBSITE;
});

const PK = "pk_test_" + "p".repeat(32);
const SK = "sk_test_" + "s".repeat(40);
const S = `${PAPI}/api/storefront`;

/** Every read that depends on the website, with the URL 0.4.6 sent for it. */
const READS: Array<[string, (d: any) => Promise<any>, string]> = [
  ["blog.list", (d) => d.blog.list(), `${S}/blog/posts`],
  ["blog.list filtered", (d) => d.blog.list({ limit: 5, page: 3, category: "a b", customFields: { pinned: true } }),
    `${S}/blog/posts?limit=5&offset=10&category=a+b&cf_pinned=true`],
  ["blog.get", (d) => d.blog.get("a/b"), `${S}/blog/posts/a%2Fb`],
  ["blog.get untracked", (d) => d.blog.get("hi", { trackViews: "none" }), `${S}/blog/posts/hi?track_views=none`],
  ["blog.getSeo", (d) => d.blog.getSeo("hi"), `${S}/seo/blog/hi`],
  ["blog.listCategories", (d) => d.blog.listCategories(), `${S}/blog/categories`],
  ["blog.categories", (d) => d.blog.categories(), `${S}/blog/categories`],
  ["seo.blogPost", (d) => d.seo.blogPost("hi"), `${S}/seo/blog/hi`],
  ["pageGroups.list", (d) => d.pageGroups.list(), `${S}/content-types`],
  ["pageGroup.all", (d) => d.pageGroup("pages").all(), `${S}/content-types/pages`],
  ["pageGroup.all paged", (d) => d.pageGroup("pages").all({ limit: 2, offset: 4 }), `${S}/content-types/pages?limit=2&offset=4`],
  ["pageGroup.count", (d) => d.pageGroup("pages").count(), `${S}/content-types/pages?limit=1`],
  ["pageGroup.get", (d) => d.pageGroup("pages").get("about"), `${S}/content-types/pages/about`],
  ["contentTypes.list", (d) => d.contentTypes.list(), `${S}/content-types`],
  ["contentTypes.listItems", (d) => d.contentTypes.listItems("pages", { limit: 2 }), `${S}/content-types/pages?limit=2`],
  ["contentTypes.getItem", (d) => d.contentTypes.getItem("pages", "about"), `${S}/content-types/pages/about`],
  ["legal.list", (d) => d.legal.list(), `${S}/legal`],
  ["legal.get", (d) => d.legal.get("terms"), `${S}/legal/terms`],
  ["sitemap.get", (d) => d.sitemap.get(), `${S}/sitemap`],
];

/** Calls beside them that say nothing about a website. */
const OTHERS: Array<[string, (d: any) => Promise<any>]> = [
  ["ping", (d) => d.ping()],
  ["global", (d) => d.getGlobalData()],
  ["pages", (d) => d.pages.getByPath("/about")],
  ["products", (d) => d.products.list({ limit: 1 })],
  ["seo.product", (d) => d.seo.product("tea")],
  ["media", (d) => d.media.getByName("hero")],
  ["templates", (d) => d.htmlTemplates.get("x")],
  ["contact", (d) => d.contact.submit({ name: "A", email: "a@example.com", content: "Hi" })],
  ["admin posts", (d) => d.admin.listPosts()],
  ["admin page groups", (d) => d.admin.listPageGroups()],
];

async function urls(options: any, calls_: Array<[string, (d: any) => Promise<any>, ...any[]]>): Promise<string[]> {
  const { calls, fetchMock } = recorder();
  const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock, ...options });
  for (const [, call] of calls_) await call(d);
  return calls.map((c) => c.url);
}

describe("website", () => {
  it("unset: every read is the request it was in 0.4.6", async () => {
    expect(await urls({}, READS)).toEqual(READS.map(([, , url]) => url));
    for (const website of ["", "   ", null, undefined]) {
      expect(await urls({ website }, READS)).toEqual(READS.map(([, , url]) => url));
      expect(new V2.DashClient({ apiKey: PK, website }).website).toBeNull();
    }
  });

  it("set: goes on those reads, after what was there", async () => {
    const wanted = READS.map(([, , url]) => `${url}${url.includes("?") ? "&" : "?"}website=asiroservices.com`);
    expect(await urls({ website: "asiroservices.com" }, READS)).toEqual(wanted);
    vi.stubEnv("NEXT_PUBLIC_DFD_WEBSITE", " asiroservices.com ");
    expect(await urls({}, READS)).toEqual(wanted);
  });

  it("is not on any other call, with the public or the secret key", async () => {
    for (const url of await urls({ website: "asiroservices.com" }, OTHERS)) expect(url).not.toContain("website=");
  });

  it("the option wins over the environment, and an empty one turns it off", () => {
    vi.stubEnv("NEXT_PUBLIC_DFD_WEBSITE", "env.com");
    expect(new V2.DashClient({ apiKey: PK }).website).toBe("env.com");
    expect(new V2.DashClient({ apiKey: PK, website: "website__1" }).website).toBe("website__1");
    expect(new V2.DashClient({ apiKey: PK, website: "" }).website).toBeNull();
    expect(new V2.DashClient({ apiKey: PK, website: null }).website).toBeNull();
  });

  it("is encoded, and reaches the server client", async () => {
    const [url] = await urls({ website: "a b&limit=1#x" }, READS.slice(0, 1));
    expect(url).toBe(`${S}/blog/posts?website=a%20b%26limit%3D1%23x`);
    const { createServerClient } = await import(pathToFileURL(path.join(ROOT, "dist/server/index.js")).href);
    expect(createServerClient({ apiKey: SK, website: "asiroservices.com" }).website).toBe("asiroservices.com");
  });

  it("two websites never share a cached answer: Next caches by URL and the URL names the website", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const seen = new Map<string, any>();
    const fetchMock = vi.fn(async (url: any, init: any) => {
      seen.set(String(url), init.next);
      return new Response("{}", { headers: { "content-type": "application/json" } });
    });
    for (const website of ["a.com", "b.com", null]) await new V2.DashClient({ apiKey: PK, fetch: fetchMock, website }).blog.list();
    expect(Array.from(seen.keys())).toEqual([`${S}/blog/posts?website=a.com`, `${S}/blog/posts?website=b.com`, `${S}/blog/posts`]);
    for (const next of seen.values()) expect(next).toEqual({ revalidate: 60, tags: ["dash4devs"] });
  });

  it("an unknown website is a DashApiError that says so", async () => {
    const { fetchMock } = recorder(() => ({ status: 400, body: { error: "unknown_website" } }));
    const err = await new V2.DashClient({ apiKey: PK, fetch: fetchMock, website: "nope.com" }).legal.list().catch((e: any) => e);
    expect([err.name, err.status, err.code]).toEqual(["DashApiError", 400, "unknown_website"]);
  });
});

describe("dash4devs CLI", () => {
  const BIN = path.join(ROOT, "dist/cli/bin.js");

  async function fakePapi() {
    const calls: string[] = [];
    const server = http.createServer((req, res) => {
      calls.push(`${req.method} ${req.url}`);
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const at = (req.url || "").split("?")[0];
        const port = (server.address() as AddressInfo).port;
        const files = at.endsWith("/manifest") ? JSON.parse(body).files : [];
        const answer = at.endsWith("/manifest")
          ? {
              deploy_id: "deploy__1",
              needs_upload: files.map((f: any) => ({ sha256: f.sha256, path: f.path, upload_url: `http://127.0.0.1:${port}/put/${f.path}` })),
              stats: { total_files: files.length, new_files: files.length, total_bytes: 1, new_bytes: 1 },
            }
          : { deploy_id: "deploy__1", active_deploy: "deploy__1", asset_prefix: "https://cdn.dashfordevs.com/sites/org__1" };
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return { calls, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
  }

  /** What `build --skip-build` then `status` ask papi, in a site whose .env files are `env`. */
  async function run(env: Record<string, string>, vars: Record<string, string> = {}) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "d4d-site-"));
    fs.mkdirSync(path.join(cwd, ".next/static/chunks"), { recursive: true });
    fs.mkdirSync(path.join(cwd, "public"));
    fs.writeFileSync(path.join(cwd, ".next/static/chunks/a.js"), "1");
    fs.writeFileSync(path.join(cwd, "public/logo.png"), "2");
    for (const [name, text] of Object.entries(env)) fs.writeFileSync(path.join(cwd, name), text);
    const papi = await fakePapi();
    const processEnv: any = { ...process.env, DEVDASH_SECRET_KEY: SK, NEXT_PUBLIC_DEVDASH_API_URL: papi.url, NO_COLOR: "1", DASH4DEVS_NO_ANIM: "1", ...vars };
    try {
      const go = (args: string[]) => promisify(execFile)(process.execPath, [BIN, ...args], { cwd, env: processEnv });
      const built = await go(["build", "--skip-build", "--no-media"]);
      const status = await go(["status"]);
      return { calls: papi.calls.filter((c) => c.includes("/api/")), out: built.stdout + status.stdout };
    } finally {
      papi.close();
    }
  }

  const CALLS = ["POST /api/v1/cdn/manifest", "POST /api/v1/cdn/uploaded", "POST /api/v1/cdn/uploaded", "POST /api/v1/cdn/activate", "GET /api/v1/cdn/status"];

  it("with no website the calls are the ones 0.4.6 made", async () => {
    const { calls, out } = await run({});
    expect(calls).toEqual(CALLS);
    expect(out).toContain("deploy__1");
    expect(out).not.toContain("Website");
  }, 60000);

  it("with one, every CDN call names it: from the environment, or the file `next build` reads", async () => {
    const wanted = CALLS.map((c) => `${c}?website=asiroservices.com`);
    const { calls, out } = await run({ ".env": "NEXT_PUBLIC_DFD_WEBSITE=other.com", ".env.production": 'NEXT_PUBLIC_DFD_WEBSITE="asiroservices.com"' });
    expect(calls).toEqual(wanted);
    expect(out).toContain("asiroservices.com");
    expect((await run({ ".env.local": "NEXT_PUBLIC_DFD_WEBSITE=other.com" }, { NEXT_PUBLIC_DFD_WEBSITE: "asiroservices.com" })).calls).toEqual(wanted);
  }, 60000);

  it("purge names it too", async () => {
    const { createApi } = await import(pathToFileURL(path.join(ROOT, "dist/cli/api.js")).href);
    const { calls, fetchMock } = recorder();
    vi.stubGlobal("fetch", fetchMock);
    try {
      await createApi({ apiUrl: PAPI, apiKey: SK, website: "a.com" }).purge(["x"]);
      await createApi({ apiUrl: PAPI, apiKey: SK }).purge(["x"]);
      await createApi({ apiUrl: PAPI, apiKey: SK, website: "a.com" }).generateImageVariants();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls.map((c) => c.url)).toEqual([`${PAPI}/api/v1/cdn/purge?website=a.com`, `${PAPI}/api/v1/cdn/purge`, `${S}/admin/media/generate-variants`]);
  });
});
