/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tag Manager: dash.tagmanager (tags.load with a public key, the secret-key admin paths, coming_soon),
 * and dash4devs/next (node rendering, verification, CSP sources, the signed revalidate route).
 */
import { createHmac } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { PAPI, ROOT, loadV2, recorder } from "./helpers";

let V2: any;
let N: any;
beforeAll(async () => {
  V2 = await loadV2();
  N = await import(pathToFileURL(path.join(ROOT, "dist/next/index.js")).href);
});

const PAYLOAD = {
  version: 3,
  container: "tagc__1",
  hipaa: false,
  head: [
    { t: "meta", attrs: { name: "google-site-verification", content: "g-123" }, tag: "tag__v", category: "necessary", load: "sync", priority: 0 },
    { t: "link", attrs: { rel: "preconnect", href: "https://www.googletagmanager.com", crossorigin: "" }, tag: "tag__l", load: "sync" },
    { t: "script", src: "https://www.googletagmanager.com/gtag/js?id=G-1", attrs: { async: true }, tag: "tag__ga", category: "analytics", load: "async" },
    { t: "script", inline: "window.dataLayer=window.dataLayer||[];", attrs: {}, tag: "tag__ga", category: "analytics", load: "sync", hash: "'sha256-AAA='" },
    { t: "style", inline: ".x{color:red}", tag: "tag__s", load: "sync", hash: "'sha256-SSS='" },
    { t: "script", src: "https://static.hotjar.com/c/hotjar.js", tag: "tag__hj", load: "after_interactive" },
    { t: "script", inline: "console.log('lazy')", tag: "tag__lz", load: "lazy", hash: "'sha256-LLL='" },
    { t: "iframe", attrs: { src: "https://evil.example" } },
    { t: "meta", attrs: { "http-equiv": "refresh", content: "0;url=https://evil.example" } },
    { t: "script", src: "http://insecure.example/x.js", load: "sync" },
    { t: "script", src: "javascript:alert(1)", load: "sync" },
    { t: "script", inline: "a</script><script>alert(1)", load: "sync" },
    { t: "script", src: "https://cdn.example/a.js", attrs: { onload: "alert(1)", "data-site": "x", style: "x" }, load: "defer" },
  ],
  bodyStart: [
    { t: "noscript", html: '<img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=1&ev=PageView&noscript=1"/>', tag: "tag__fb" },
  ],
  bodyEnd: [
    { t: "noscript", html: '<img src="https://x.example/p.gif"><script>alert(1)</script>', tag: "tag__bad" },
    { t: "noscript", html: '<img src="https://x.example/p.gif" onerror="alert(1)">', tag: "tag__bad2" },
    { t: "script", inline: "fbq('init','1')", tag: "tag__fb", load: "sync", hash: "'sha256-FFF='" },
    { t: "meta", attrs: { name: "x", content: "body meta is not allowed" } },
  ],
  verification: { google: "g-123", other: { "facebook-domain-verification": "fb-9", empty: "" } },
  consent: { mode: "off", defaults: { analytics: false, marketing: false } },
  csp: {
    script: ["https://www.googletagmanager.com", "https://static.hotjar.com"],
    connect: ["https://www.google-analytics.com"],
    img: ["https://www.facebook.com"],
    frame: [],
    style: [],
    hashes: ["'sha256-AAA='", "'sha256-SSS='", "'sha256-LLL='", "'sha256-FFF='"],
  },
};

function client(apiKey: string, responder?: any) {
  const rec = recorder(responder || (() => ({ body: PAYLOAD })));
  const dash = new V2.DashClient({ apiKey, fetch: rec.fetchMock });
  return { dash, ...rec };
}

describe("dash.tagmanager.tags.load (public key)", () => {
  it("GETs tags/published with scope, container, host and env, and normalizes the payload", async () => {
    const { dash, calls } = client("pk_test_x");
    const out = await dash.tagmanager.tags.load({ scope: "authenticated", container: "tagc__1", host: "shop.example.com", env: "preview" });
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe(
      `${PAPI}/api/storefront/tags/published?scope=authenticated&container=tagc__1&host=shop.example.com&env=preview`
    );
    expect(calls[0].headers["x-api-key"]).toBe("pk_test_x");
    expect(out.version).toBe(3);
    expect(out.head).toHaveLength(PAYLOAD.head.length);
  });

  it("defaults scope to public and fills every list when the server sends an empty container", async () => {
    const { dash, calls } = client("pk_test_x", () => ({ body: { version: null } }));
    const out = await dash.tagmanager.tags.load();
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/tags/published?scope=public`);
    expect(out).toEqual({
      version: null,
      container: null,
      hipaa: false,
      head: [],
      bodyStart: [],
      bodyEnd: [],
      verification: {},
      consent: { mode: "off", defaults: {} },
      csp: { script: [], connect: [], img: [], frame: [], style: [], hashes: [] },
    });
  });

  it("passes Next's cache options through (no forced no-store)", async () => {
    const seen: any[] = [];
    const fetchMock = vi.fn(async (_u: string, init: any) => {
      seen.push(init);
      return new Response(JSON.stringify(PAYLOAD), { status: 200 });
    });
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await dash.tagmanager.tags.load({}, { next: { tags: ["dash-tags"], revalidate: 300 } });
    expect(seen[0].next).toEqual({ tags: ["dash-tags"], revalidate: 300 });
    expect(seen[0].cache).toBeUndefined();
    expect(seen[0].signal).toBeUndefined();
  });
});

describe("dash.tagmanager admin (secret key)", () => {
  it("calls the papi admin/tags routes with the right methods and bodies", async () => {
    const { dash, calls } = client("sk_test_x", () => ({ body: { ok: true } }));
    const tm = dash.tagmanager;
    const A = `${PAPI}/api/storefront/admin/tags`;
    await tm.vendors.list();
    await tm.containers.list();
    await tm.containers.create({ name: "Main", domains: ["shop.example.com"] });
    await tm.containers.get("tagc__1");
    await tm.containers.update("tagc__1", { is_default: true });
    await tm.containers.delete("tagc__1");
    await tm.tags.list({ container: "tagc__1" });
    await tm.tags.create({ container: "tagc__1", name: "GA4", kind: "template", vendor: "ga4", params: { measurement_id: "G-1" }, placement: "head" });
    await tm.tags.get({ container: "tagc__1", id: "tag__1" });
    await tm.tags.update({ container: "tagc__1", id: "tag__1" }, { enabled: false });
    await tm.tags.delete({ container: "tagc__1", id: "tag__1" });
    await tm.publish({ container: "tagc__1", notes: "GA4" });
    await tm.versions.list({ container: "tagc__1" });
    await tm.versions.rollback({ container: "tagc__1", number: 2 });
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", `${A}/vendors`],
      ["GET", `${A}/containers`],
      ["POST", `${A}/containers`],
      ["GET", `${A}/containers/tagc__1`],
      ["PATCH", `${A}/containers/tagc__1`],
      ["DELETE", `${A}/containers/tagc__1`],
      ["GET", `${A}/containers/tagc__1/tags`],
      ["POST", `${A}/containers/tagc__1/tags`],
      ["GET", `${A}/containers/tagc__1/tags/tag__1`],
      ["PATCH", `${A}/containers/tagc__1/tags/tag__1`],
      ["DELETE", `${A}/containers/tagc__1/tags/tag__1`],
      ["POST", `${A}/containers/tagc__1/publish`],
      ["GET", `${A}/containers/tagc__1/versions`],
      ["POST", `${A}/containers/tagc__1/versions/2/rollback`],
    ]);
    expect(calls[2].body).toEqual({ name: "Main", domains: ["shop.example.com"] });
    expect(calls[7].body).toEqual({ name: "GA4", kind: "template", vendor: "ga4", params: { measurement_id: "G-1" }, placement: "head" });
    expect(calls[9].body).toEqual({ enabled: false });
    expect(calls[11].body).toEqual({ notes: "GA4" });
    for (const c of calls) expect(c.headers["x-api-key"]).toBe("sk_test_x");
  });

  it("ids are path-encoded", async () => {
    const { dash, calls } = client("sk_test_x", () => ({ body: {} }));
    await dash.tagmanager.tags.get({ container: "a/b", id: "c d" });
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/admin/tags/containers/a%2Fb/tags/c%20d`);
  });

  it("a public key is refused before any request", async () => {
    const { dash, calls } = client("pk_test_x");
    const err = await dash.tagmanager.containers.list().catch((e: any) => e);
    expect(V2.isDashApiError(err)).toBe(true);
    expect(err.code).toBe("secret_key_required");
    expect(calls).toHaveLength(0);
  });

  it("the 403 coming_soon answer is a DashApiError with code coming_soon and the server's sentence", async () => {
    const sentence = "Tag Manager is coming soon. It opens to every organization at launch.";
    const { dash } = client("sk_test_x", () => ({ status: 403, body: { error: sentence, code: "coming_soon" } }));
    const err = await dash.tagmanager.containers.list().catch((e: any) => e);
    expect(err).toBeInstanceOf(V2.DashApiError);
    expect(err.status).toBe(403);
    expect(err.code).toBe("coming_soon");
    expect(err.code).toBe(V2.COMING_SOON);
    expect(err.message).toBe(sentence);
    expect(V2.isComingSoonError(err)).toBe(true);
  });

  it("parse errors keep their per-line list", async () => {
    const body = { error: "Line 2: <div> is not allowed in a tag.", code: "parse_error", errors: [{ line: 2, message: "<div> is not allowed" }] };
    const { dash } = client("sk_test_x", () => ({ status: 400, body }));
    const err = await dash.tagmanager.tags.create({ container: "tagc__1", name: "X", kind: "custom_html", code: "<div>" }).catch((e: any) => e);
    expect(err.code).toBe("parse_error");
    expect(err.details.errors).toEqual(body.errors);
  });
});

describe("dash4devs/next rendering", () => {
  it("DashHeadTags renders only the contract's head nodes, safely", async () => {
    const { dash } = client("pk_test_x");
    const el = await N.DashHeadTags({ dash, nonce: "n0nce" });
    const html = renderToStaticMarkup(el);
    expect(html).toContain('<meta name="google-site-verification" content="g-123"/>');
    expect(html).toContain('<link rel="preconnect" href="https://www.googletagmanager.com" crossorigin=""/>');
    expect(html).toContain('<script nonce="n0nce" async="" data-dash-tag="tag__ga" src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>');
    expect(html).toContain('<script nonce="n0nce" data-dash-tag="tag__ga">window.dataLayer=window.dataLayer||[];</script>');
    expect(html).toContain('<style nonce="n0nce" data-dash-tag="tag__s">.x{color:red}</style>');
    // defer from load, data-* kept, event handler and style dropped
    expect(html).toContain('<script nonce="n0nce" data-site="x" defer="" src="https://cdn.example/a.js"></script>');
    expect(html).not.toContain("onload");
    expect(html).not.toContain("iframe");
    expect(html).not.toContain("refresh");
    expect(html).not.toContain("insecure.example");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("alert(1)");
    // after_interactive / lazy are in the server HTML too: a src as <script defer>, inline code held for the loader
    expect(html).toContain('<script nonce="n0nce" data-dash-tag="tag__hj" defer="" src="https://static.hotjar.com/c/hotjar.js"></script>');
    expect(html).toContain(
      `<script nonce="n0nce" data-dash-tag="tag__lz" type="text/plain" data-dash-load="lazy">console.log('lazy')</script>`
    );
    expect(html).toContain(`<script id="dash-tags-loader" nonce="n0nce">${N.DASH_TAGS_LOADER_JS}</script>`);
    expect(html).not.toContain("data-strategy");
    expect(html.match(/static\.hotjar\.com/g)).toHaveLength(1);
  });

  it("an inline after-interactive custom tag is in the server HTML, in place, followed by the loader once", async () => {
    const { dash } = client("pk_test_x", () => ({
      body: {
        head: [{ t: "script", inline: 'alert("This tag is working!"); ', attrs: {}, tag: "tag__c", category: "marketing", load: "after_interactive", hash: "'sha256-CCC='" }],
        bodyEnd: [{ t: "script", src: "https://cdn.example/idle.js", attrs: { type: "module", async: true }, tag: "tag__i", load: "lazy" }],
      },
    }));
    const head = renderToStaticMarkup(await N.DashHeadTags({ dash }));
    expect(head).toBe(
      `<script data-dash-tag="tag__c" type="text/plain" data-dash-load="after_interactive">alert("This tag is working!"); </script>` +
        `<script id="dash-tags-loader">${N.DASH_TAGS_LOADER_JS}</script>`
    );
    const body = renderToStaticMarkup(await N.DashBodyTags({ dash, placement: "end" }));
    expect(body).toBe(
      `<script type="text/plain" data-dash-tag="tag__i" data-dash-type="module" data-dash-load="lazy" data-dash-src="https://cdn.example/idle.js"></script>` +
        `<script id="dash-tags-loader">${N.DASH_TAGS_LOADER_JS}</script>`
    );
    // a page with nothing deferred gets no loader
    const { dash: plain } = client("pk_test_x", () => ({ body: { head: [{ t: "script", inline: "x=1", load: "sync" }] } }));
    expect(renderToStaticMarkup(await N.DashHeadTags({ dash: plain }))).toBe("<script>x=1</script>");
  });

  it("deferred scripts that fail the checks are dropped, never held", async () => {
    const { dash } = client("pk_test_x", () => ({
      body: {
        head: [
          { t: "script", inline: "a</script><script>alert(1)", load: "after_interactive" },
          { t: "script", src: "http://insecure.example/x.js", load: "lazy" },
          { t: "script", src: "javascript:alert(1)", load: "after_interactive" },
        ],
      },
    }));
    expect(await N.DashHeadTags({ dash })).toBeNull();
  });

  it("the loader runs held scripts in the browser, once, in global scope, after parsing and when idle", async () => {
    const { JSDOM } = await import("jsdom");
    const { dash } = client("pk_test_x", () => ({
      body: {
        head: [
          { t: "script", inline: "var dashSeen=(window.dashSeen||[]);dashSeen.push('ai');window.dashSeen=dashSeen;function dashGlobal(){return 7}", tag: "tag__a", load: "after_interactive" },
          { t: "script", inline: "window.dashSeen.push('idle')", tag: "tag__b", load: "lazy" },
        ],
        bodyEnd: [{ t: "script", inline: "window.dashSeen.push('body:'+document.getElementById('late').textContent)", tag: "tag__c", load: "after_interactive" }],
      },
    }));
    const head = renderToStaticMarkup(await N.DashHeadTags({ dash, nonce: "abc" }));
    const end = renderToStaticMarkup(await N.DashBodyTags({ dash, placement: "end", nonce: "abc" }));
    const html = `<!doctype html><html><head>${head}</head><body><p>hello</p>${end}<p id="late">late</p></body></html>`;
    const dom = new JSDOM(html, { runScripts: "dangerously", url: "https://site.example/" });
    const w: any = dom.window;
    await new Promise<void>((resolve) => {
      const check = () => (w.document.readyState === "complete" ? setTimeout(resolve, 50) : setTimeout(check, 5));
      check();
    });
    // after_interactive ran once the document was parsed (it saw the paragraph after it), lazy after load
    expect(w.dashSeen).toEqual(["ai", "body:late", "idle"]);
    // top-level declarations are globals, as in a plain <script>
    expect(typeof w.dashGlobal).toBe("function");
    // two loaders in the HTML, one ran; each held script ran once
    expect(w.document.querySelectorAll("#dash-tags-loader")).toHaveLength(2);
    expect(w.document.querySelectorAll('script[data-dash-tag="tag__a"]')).toHaveLength(2);
    const ran = w.document.querySelector('script[data-dash-tag="tag__a"]:not([type])');
    expect(ran.parentNode).toBe(w.document.head);
    dom.window.close();
  });

  it("dashTagsCsp allows the loader by hash only when a held script needs it", async () => {
    const { createHash } = await import("node:crypto");
    const loaderHash = `'sha256-${createHash("sha256").update(N.DASH_TAGS_LOADER_JS).digest("base64")}'`;
    const held = client("pk_test_x", () => ({ body: { head: [{ t: "script", inline: "x", load: "lazy", hash: "'sha256-X='" }], csp: { hashes: ["'sha256-X='"] } } }));
    expect((await N.dashTagsCsp(held.dash))["script-src"]).toEqual(["'sha256-X='", loaderHash]);
    const deferSrc = client("pk_test_x", () => ({ body: { head: [{ t: "script", src: "https://a.example/a.js", load: "after_interactive" }], csp: { script: ["https://a.example"] } } }));
    expect((await N.dashTagsCsp(deferSrc.dash))["script-src"]).toEqual(["https://a.example"]);
  });

  it("verification={false} leaves the verification metas to generateMetadata", async () => {
    const { dash } = client("pk_test_x");
    const html = renderToStaticMarkup(await N.DashHeadTags({ dash, verification: false }));
    expect(html).not.toContain("google-site-verification");
    expect(html).toContain("preconnect");
  });

  it("DashBodyTags renders noscript <img> pixels and body scripts, nothing else", async () => {
    const { dash } = client("pk_test_x");
    const start = renderToStaticMarkup(await N.DashBodyTags({ dash, placement: "start" }));
    expect(start).toBe(
      '<noscript data-dash-tag="tag__fb"><img height="1" width="1" style="display:none" src="https://www.facebook.com/tr?id=1&ev=PageView&noscript=1"/></noscript>'
    );
    const end = renderToStaticMarkup(await N.DashBodyTags({ dash, placement: "end" }));
    expect(end).toBe(`<script data-dash-tag="tag__fb">fbq('init','1')</script>`);
    const all = renderToStaticMarkup(await N.DashBodyTags({ dash }));
    expect(all).toBe(start + end);
  });

  it("consent-held scripts render inert", async () => {
    const { dash } = client("pk_test_x", () => ({
      body: { head: [{ t: "script", src: "https://connect.facebook.net/en_US/fbevents.js", load: "async", inert: true, consent: "marketing", tag: "tag__m" }] },
    }));
    const html = renderToStaticMarkup(await N.DashHeadTags({ dash }));
    expect(html).toBe('<script data-dash-tag="tag__m" type="text/plain" data-dash-consent="marketing" data-dash-src="https://connect.facebook.net/en_US/fbevents.js"></script>');
  });

  it("a load error renders nothing and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { fetchMock } = recorder(() => ({ status: 503, body: { error: "down" } }));
      const d = new V2.DashClient({ apiKey: "pk_test_x", retries: 0, fetch: fetchMock });
      expect(await N.DashHeadTags({ dash: d })).toBeNull();
      expect(await N.DashBodyTags({ dash: d })).toBeNull();
      expect(await N.dashVerification(d)).toEqual({});
      expect(await N.dashTagsCsp(d)).toEqual({ "script-src": [], "style-src": [], "connect-src": [], "img-src": [], "frame-src": [] });
      const broken = { tagmanager: { tags: { load: () => Promise.reject(new TypeError("boom")) } } };
      expect(await N.DashHeadTags({ dash: broken })).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it("loads through Next's Data Cache under dash-tags for 5 minutes", async () => {
    const load = vi.fn(async () => PAYLOAD);
    await N.loadDashTags({ tagmanager: { tags: { load } } }, { scope: "public", host: "shop.example.com" });
    expect(load).toHaveBeenCalledWith({ scope: "public", host: "shop.example.com" }, { next: { tags: ["dash-tags"], revalidate: 300 } });
  });

  it("dashVerification answers Next's Metadata verification shape", async () => {
    const { dash } = client("pk_test_x");
    expect(await N.dashVerification(dash)).toEqual({ google: "g-123", other: { "facebook-domain-verification": "fb-9" } });
  });

  it("dashTagsCsp sorts origins and hashes by directive", async () => {
    const { dash } = client("pk_test_x");
    const { createHash } = await import("node:crypto");
    const loaderHash = `'sha256-${createHash("sha256").update(N.DASH_TAGS_LOADER_JS).digest("base64")}'`;
    expect(await N.dashTagsCsp(dash)).toEqual({
      "script-src": ["https://www.googletagmanager.com", "https://static.hotjar.com", "'sha256-AAA='", "'sha256-LLL='", "'sha256-FFF='", loaderHash],
      "style-src": ["'sha256-SSS='"],
      "connect-src": ["https://www.google-analytics.com"],
      "img-src": ["https://www.facebook.com"],
      "frame-src": [],
    });
  });
});

describe("dashTagsRevalidate", () => {
  const SECRET = "whsec_test";
  const sign = (ts: string, body: string, secret = SECRET) => "sha256=" + createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  const req = (body: string, headers: Record<string, string>) =>
    new Request("https://shop.example.com/api/dash-tags", { method: "POST", body, headers });

  it("a good signature revalidates the dash-tags tag", async () => {
    const cache: any = await import("next/cache");
    const before = cache.revalidated.length;
    const body = JSON.stringify({ tags: ["dash-tags"], container: "tagc__1", version: 4 });
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await N.dashTagsRevalidate(SECRET)(req(body, { "X-Dash-Timestamp": ts, "X-Dash-Signature": sign(ts, body) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revalidated: true, tag: "dash-tags", version: 4 });
    expect(cache.revalidated.slice(before)).toEqual([["tag", "dash-tags"]]);
  });

  it("refuses a wrong secret, a changed body, a missing header and an old or future timestamp", async () => {
    const cache: any = await import("next/cache");
    const before = cache.revalidated.length;
    const handler = N.dashTagsRevalidate(SECRET);
    const body = JSON.stringify({ tags: ["dash-tags"] });
    const now = Math.floor(Date.now() / 1000);
    const ts = String(now);
    const cases: Array<[Request, string]> = [
      [req(body, { "X-Dash-Timestamp": ts, "X-Dash-Signature": sign(ts, body, "other") }), "bad_signature"],
      [req(body + " ", { "X-Dash-Timestamp": ts, "X-Dash-Signature": sign(ts, body) }), "bad_signature"],
      [req(body, { "X-Dash-Timestamp": ts }), "missing_signature"],
      [req(body, { "X-Dash-Timestamp": String(now - 301), "X-Dash-Signature": sign(String(now - 301), body) }), "stale_timestamp"],
      [req(body, { "X-Dash-Timestamp": String(now + 301), "X-Dash-Signature": sign(String(now + 301), body) }), "stale_timestamp"],
      [req(body, { "X-Dash-Timestamp": "abc", "X-Dash-Signature": sign("abc", body) }), "stale_timestamp"],
    ];
    for (const [r, error] of cases) {
      const res = await handler(r);
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe(error);
    }
    expect(cache.revalidated.length).toBe(before);
  });

  it("the 300 s window holds at its edge, and no secret is a 500", async () => {
    expect(await N.verifyDashTagsSignature(SECRET, "1000", sign("1000", "{}"), "{}", 1300)).toEqual({ ok: true });
    expect((await N.verifyDashTagsSignature(SECRET, "1000", sign("1000", "{}"), "{}", 1301)).ok).toBe(false);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await N.dashTagsRevalidate(undefined)(req("{}", { "X-Dash-Timestamp": "1", "X-Dash-Signature": "sha256=00" }));
      expect(res.status).toBe(500);
    } finally {
      err.mockRestore();
    }
  });
});

describe("dash4devs main entry", () => {
  it("never imports next at module load (only dist/next does)", async () => {
    const fs = await import("node:fs");
    const src = fs.readFileSync(path.join(ROOT, "dist/index.js"), "utf8") + fs.readFileSync(path.join(ROOT, "dist/services/tagmanager.js"), "utf8");
    expect(src).not.toMatch(/^import .* from ["']next/m);
    expect(React).toBeTruthy();
  });
});
