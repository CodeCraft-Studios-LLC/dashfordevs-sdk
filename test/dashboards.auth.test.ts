/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/** dash4devs/dashboards: the sign-in route handlers (login, callback, logout, session, accessToken). */
import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EnterScreen, createDashboardAuth } from "../src/dashboards/index";

const SECRET = "x".repeat(40);
const CONFIG = {
  issuer: "https://accounts.dashfordevs.com/o",
  clientId: "dash-client",
  clientSecret: "shh",
  redirectUri: "https://acme.dashboards.dashfordevs.com/api/auth/callback",
  baseUrl: "https://acme.dashboards.dashfordevs.com",
  sessionSecret: SECRET,
};

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** An ID token as accounts issues it for this client (issuer, audience, a live exp), plus `claims`. */
const idToken = (claims: Record<string, unknown>) =>
  `${b64({ alg: "none" })}.${b64({ iss: CONFIG.issuer, aud: CONFIG.clientId, exp: Math.floor(Date.now() / 1000) + 3600, ...claims })}.sig`;

/** name=value pairs from a response's Set-Cookie headers, as a Cookie request header. */
function cookieHeaderFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");
}

function tokenFetch(tokens: Record<string, unknown>[]) {
  const calls: { url: string; init: any }[] = [];
  const mock = vi.fn(async (url: string, init: any) => {
    calls.push({ url: String(url), init });
    if (String(url).includes("openid-configuration")) {
      return new Response(JSON.stringify({ end_session_endpoint: "https://accounts.dashfordevs.com/o/logout/" }), { status: 200 });
    }
    const next = tokens.shift();
    return new Response(JSON.stringify(next), { status: next ? 200 : 400 });
  });
  vi.stubGlobal("fetch", mock);
  return calls;
}

async function signIn(auth: ReturnType<typeof createDashboardAuth>, next = "/reports", expiresIn = 600) {
  const login = await auth.login(new Request(`https://acme.dashboards.dashfordevs.com/api/auth/login?next=${encodeURIComponent(next)}`));
  const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
  tokenFetch([
    {
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_in: expiresIn,
      id_token: idToken({ sub: "user__1", name: "Ada Lovelace", email: "ada@example.com", picture: "https://cdn.example/a.png" }),
    },
  ]);
  const cb = await auth.callback(
    new Request(`${CONFIG.redirectUri}?code=abc&state=${state}`, { headers: { cookie: cookieHeaderFrom(login) } }),
  );
  return { login, cb, state };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("dashboard sign-in", () => {
  it("login redirects to the issuer with S256 PKCE and state", async () => {
    const auth = createDashboardAuth(CONFIG);
    const res = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("location")!);
    expect(url.origin + url.pathname).toBe("https://accounts.dashfordevs.com/o/authorize/");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("dash-client");
    expect(url.searchParams.get("redirect_uri")).toBe(CONFIG.redirectUri);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBeTruthy();

    const cookies = res.headers.getSetCookie();
    const verifier = cookies.find((c) => c.startsWith("__Host-dfd_oidc_verifier="))!.split(";")[0].split("=")[1];
    expect(url.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(cookies.find((c) => c.startsWith("__Host-dfd_oidc_state="))).toContain(url.searchParams.get("state")!);
    for (const c of cookies) {
      expect(c).toContain("HttpOnly");
      expect(c).toContain("Secure");
      expect(c).toContain("SameSite=Lax");
      expect(c).not.toContain("Domain=");
    }
  });

  it("callback rejects a state mismatch (400)", async () => {
    const auth = createDashboardAuth(CONFIG);
    const login = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    const fetchMock = tokenFetch([]);
    const res = await auth.callback(
      new Request(`${CONFIG.redirectUri}?code=abc&state=forged`, { headers: { cookie: cookieHeaderFrom(login) } }),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).toHaveLength(0);
    expect(res.headers.getSetCookie().join(";")).not.toContain("dfd_dash_session=ey");
  });

  it("a provider error goes to the Enter screen with the code, never to / (which would sign in again)", async () => {
    const auth = createDashboardAuth(CONFIG);
    const login = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    const calls = tokenFetch([]);
    const res = await auth.callback(
      new Request(`${CONFIG.redirectUri}?error=access_denied&state=x`, { headers: { cookie: cookieHeaderFrom(login) } }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/enter?error=access_denied");
    expect(calls).toHaveLength(0);
    expect(res.headers.getSetCookie().join(";")).not.toContain("dfd_dash_session=ey");
  });

  it("a provider error keeps the page the visitor asked for", async () => {
    const auth = createDashboardAuth(CONFIG);
    const login = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login?next=%2Freports"));
    tokenFetch([]);
    const res = await auth.callback(
      new Request(`${CONFIG.redirectUri}?error=server_error`, { headers: { cookie: cookieHeaderFrom(login) } }),
    );
    expect(res.headers.get("location")).toBe("/enter?error=server_error&next=%2Freports");
  });

  it("logout returns to the address with a trailing slash even when baseUrl has one already", async () => {
    const auth = createDashboardAuth({ ...CONFIG, baseUrl: "https://acme.dashboards.dashfordevs.com/" });
    tokenFetch([]);
    const res = await auth.logout(new Request("https://acme.dashboards.dashfordevs.com/api/auth/logout", { method: "POST" }));
    const to = new URL(res.headers.get("location")!);
    expect(to.searchParams.get("post_logout_redirect_uri")).toBe("https://acme.dashboards.dashfordevs.com/");
  });

  it("callback stores the session and redirects to next", async () => {
    const auth = createDashboardAuth(CONFIG);
    const { cb } = await signIn(auth, "/reports?tab=2");
    expect(cb.status).toBe(302);
    expect(cb.headers.get("location")).toBe("/reports?tab=2");
    const cookies = cb.headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith("dfd_dash_session="))!;
    expect(session).toContain("HttpOnly");
    expect(session).toContain("Secure");
    expect(session).not.toContain("Domain=");
    expect(session).not.toContain("access-1");

    const req = new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: cookieHeaderFrom(cb) } });
    const s = await auth.session(req);
    expect(s).toMatchObject({ userId: "user__1", name: "Ada Lovelace", email: "ada@example.com", picture: "https://cdn.example/a.png" });
    expect(s!.expiresAt).toBeGreaterThan(Date.now() / 1000);
    expect(await auth.accessToken(req)).toBe("access-1");
  });

  it("callback sends the client secret by HTTP Basic and the PKCE verifier", async () => {
    const auth = createDashboardAuth(CONFIG);
    const login = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
    const calls = tokenFetch([{ access_token: "a", refresh_token: "r", expires_in: 600, id_token: idToken({ sub: "u" }) }]);
    await auth.callback(new Request(`${CONFIG.redirectUri}?code=abc&state=${state}`, { headers: { cookie: cookieHeaderFrom(login) } }));
    expect(calls[0].url).toBe("https://accounts.dashfordevs.com/o/token/");
    expect(calls[0].init.headers.Authorization).toBe("Basic " + Buffer.from("dash-client:shh").toString("base64"));
    const body = calls[0].init.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code_verifier")).toBeTruthy();
  });

  it("next is same-site only", async () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
      const auth = createDashboardAuth(CONFIG);
      const { cb } = await signIn(auth, bad);
      expect(cb.headers.get("location"), bad).toBe("/");
    }
  });

  it("uses __Host- transient cookies over https and bare names on http localhost", async () => {
    const https = await createDashboardAuth(CONFIG).login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    expect(https.headers.getSetCookie().every((c) => c.startsWith("__Host-dfd_oidc_"))).toBe(true);
    const local = createDashboardAuth({ ...CONFIG, baseUrl: "http://localhost:3000", redirectUri: "http://localhost:3000/api/auth/callback" });
    const res = await local.login(new Request("http://localhost:3000/api/auth/login"));
    expect(res.headers.getSetCookie().every((c) => c.startsWith("dfd_oidc_") && !c.includes("Secure"))).toBe(true);
  });

  it("requests the accounts profile and orgs scopes by default", async () => {
    const res = await createDashboardAuth(CONFIG).login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    expect(new URL(res.headers.get("location")!).searchParams.get("scope")).toBe("openid profile email accounts:profile:read accounts:orgs:read");
  });

  it("callback rejects a token response without a usable access token, sub or expiry (502, transients cleared)", async () => {
    const bad = [
      { refresh_token: "r", expires_in: 600 },
      { access_token: "a", refresh_token: "r", expires_in: "soon", id_token: idToken({ sub: "u" }) },
      { access_token: "a", refresh_token: "r", expires_in: 600, id_token: idToken({ name: "No Sub" }) },
      { access_token: "a", refresh_token: "r", expires_in: 600 },
    ];
    for (const tokens of bad) {
      const auth = createDashboardAuth(CONFIG);
      const login = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
      const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
      tokenFetch([tokens]);
      const res = await auth.callback(new Request(`${CONFIG.redirectUri}?code=abc&state=${state}`, { headers: { cookie: cookieHeaderFrom(login) } }));
      expect(res.status).toBe(502);
      const set = res.headers.getSetCookie();
      expect(set.some((c) => c.startsWith("dfd_dash_session=") && !c.includes("Max-Age=0"))).toBe(false);
      expect(set.filter((c) => c.startsWith("__Host-dfd_oidc_") && c.includes("Max-Age=0"))).toHaveLength(3);
    }
  });

  it("a tampered next cookie is ignored too", async () => {
    const auth = createDashboardAuth(CONFIG);
    const login = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
    tokenFetch([{ access_token: "a", refresh_token: "r", expires_in: 600, id_token: idToken({ sub: "u" }) }]);
    const cookie = cookieHeaderFrom(login).replace(/__Host-dfd_oidc_next=[^;]*/, "__Host-dfd_oidc_next=" + encodeURIComponent("https://evil.example"));
    const res = await auth.callback(new Request(`${CONFIG.redirectUri}?code=abc&state=${state}`, { headers: { cookie } }));
    expect(res.headers.get("location")).toBe("/");
  });

  it("session is null without cookie", async () => {
    const auth = createDashboardAuth(CONFIG);
    expect(await auth.session(new Request("https://acme.dashboards.dashfordevs.com/"))).toBeNull();
    expect(await auth.accessToken(new Request("https://acme.dashboards.dashfordevs.com/"))).toBeNull();
    const junk = new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: "dfd_dash_session=not.a.jwe" } });
    expect(await auth.session(junk)).toBeNull();
  });

  it("a session sealed under another secret is rejected", async () => {
    const { cb } = await signIn(createDashboardAuth(CONFIG));
    const other = createDashboardAuth({ ...CONFIG, sessionSecret: "y".repeat(40) });
    expect(await other.session(new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: cookieHeaderFrom(cb) } }))).toBeNull();
  });

  it("accessToken refreshes when under 60 seconds left", async () => {
    const auth = createDashboardAuth(CONFIG);
    const { cb } = await signIn(auth, "/", 30);
    const req = new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: cookieHeaderFrom(cb) } });
    const calls = tokenFetch([{ access_token: "access-2", refresh_token: "refresh-2", expires_in: 600 }]);

    const result = await auth.accessTokenResult(req);
    expect(result.token).toBe("access-2");
    expect(result.setCookie).toContain("dfd_dash_session=");
    const body = calls[0].init.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-1");

    // A second request with the same stale cookie must not spend the rotated-away refresh token.
    expect(await auth.accessToken(req)).toBe("access-2");
    expect(calls).toHaveLength(1);

    // The new cookie carries the rotated session and the identity from the first sign-in.
    const fresh = new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: result.setCookie!.split(";")[0] } });
    expect(await auth.session(fresh)).toMatchObject({ userId: "user__1", name: "Ada Lovelace" });
    expect(await auth.accessToken(fresh)).toBe("access-2");
  });

  it("a failed refresh clears the session cookie", async () => {
    const auth = createDashboardAuth(CONFIG);
    const { cb } = await signIn(auth, "/", 30);
    tokenFetch([]); // token endpoint answers 400
    const req = new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: cookieHeaderFrom(cb) } });
    const result = await auth.accessTokenResult(req);
    expect(result.token).toBeNull();
    expect(result.setCookie).toMatch(/^dfd_dash_session=;/);
    expect(result.setCookie).toContain("Max-Age=0");
  });

  it("a truncated GCM tag or odd iv is rejected", async () => {
    const { cb } = await signIn(createDashboardAuth(CONFIG));
    const auth = createDashboardAuth(CONFIG);
    const token = decodeURIComponent(cookieHeaderFrom(cb).match(/dfd_dash_session=([^;]*)/)![1]);
    const ask = (t: string) => auth.session(new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: `dfd_dash_session=${encodeURIComponent(t)}` } }));
    expect(await ask(token)).not.toBeNull();
    const parts = token.split(".");
    for (const n of [4, 8, 12, 15]) {
      const tag = Buffer.from(parts[4], "base64url").subarray(0, n).toString("base64url");
      expect(await ask([...parts.slice(0, 4), tag].join(".")), `tag ${n}`).toBeNull();
    }
    expect(await ask([parts[0], parts[1], Buffer.from(parts[2], "base64url").subarray(0, 8).toString("base64url"), parts[3], parts[4]].join("."))).toBeNull();
    expect(await ask(["e30", ...parts.slice(1)].join("."))).toBeNull();
  });

  it("a cookie with bad percent-encoding is treated as missing", async () => {
    const auth = createDashboardAuth(CONFIG);
    const req = new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: "dfd_dash_session=%" } });
    expect(await auth.session(req)).toBeNull();
    expect(await auth.accessToken(req)).toBeNull();
    const cb = await auth.callback(new Request(`${CONFIG.redirectUri}?code=a&state=b`, { headers: { cookie: "__Host-dfd_oidc_state=%; __Host-dfd_oidc_verifier=%" } }));
    expect(cb.status).toBe(400);
  });

  it("accessToken does not refresh when enough time is left", async () => {
    const auth = createDashboardAuth(CONFIG);
    const { cb } = await signIn(auth, "/", 600);
    const calls = tokenFetch([]);
    const req = new Request("https://acme.dashboards.dashfordevs.com/", { headers: { cookie: cookieHeaderFrom(cb) } });
    expect(await auth.accessToken(req)).toBe("access-1");
    expect(calls).toHaveLength(0);
  });

  it("logout clears the cookie and goes to the end-session endpoint with the id token hint", async () => {
    const auth = createDashboardAuth(CONFIG);
    const { cb } = await signIn(auth);
    tokenFetch([]);
    const res = await auth.logout(new Request("https://acme.dashboards.dashfordevs.com/api/auth/logout", { headers: { cookie: cookieHeaderFrom(cb) } }));
    const to = new URL(res.headers.get("location")!);
    expect(to.origin + to.pathname).toBe("https://accounts.dashfordevs.com/o/logout/");
    expect(to.searchParams.get("id_token_hint")).toBeTruthy();
    // Exactly what accounts registers (`https://<host>/`); django-oauth-toolkit compares the path exactly.
    expect(to.searchParams.get("post_logout_redirect_uri")).toBe("https://acme.dashboards.dashfordevs.com/");
    expect(res.headers.getSetCookie().find((c) => c.startsWith("dfd_dash_session="))).toContain("Max-Age=0");
  });
});

describe("EnterScreen", () => {
  it("shows the name and the entering line", () => {
    const html = renderToString(createElement(EnterScreen, { name: "Acme", logoUrl: "https://cdn.example/l.png" }));
    expect(html).toContain("Entering Acme");
    expect(html).toContain("https://cdn.example/l.png");
  });
});

describe("ID token checks", () => {
  async function callbackWith(claims: Record<string, unknown>) {
    const auth = createDashboardAuth(CONFIG);
    const login = await auth.login(new Request("https://acme.dashboards.dashfordevs.com/api/auth/login"));
    const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
    tokenFetch([{ access_token: "a", refresh_token: "r", expires_in: 600, id_token: idToken({ sub: "user__1", ...claims }) }]);
    return auth.callback(new Request(`${CONFIG.redirectUri}?code=abc&state=${state}`, { headers: { cookie: cookieHeaderFrom(login) } }));
  }

  it.each([
    ["another issuer", { iss: "https://evil.example/o" }],
    ["another client", { aud: "someone-else" }],
    ["expired", { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ["no expiry", { exp: undefined }],
    ["issued in the future", { iat: Math.floor(Date.now() / 1000) + 3600 }],
  ])("refuses a token from %s", async (_why, claims) => {
    const res = await callbackWith(claims);
    expect(res.status).toBe(502);
    expect(res.headers.getSetCookie().join(";")).not.toContain("dfd_dash_session=ey");
  });

  it("accepts an audience list that names this client", async () => {
    const res = await callbackWith({ aud: ["dash-client"] });
    expect(res.status).toBe(302);
  });
});

describe("a dashboard under a base path (several on one host)", () => {
  const PATHED = {
    ...CONFIG,
    redirectUri: "https://dashboards.dashfordevs.com/asiro/api/auth/callback",
    baseUrl: "https://dashboards.dashfordevs.com/asiro",
  };

  it("scopes every cookie to the path and uses __Secure- names", async () => {
    const auth = createDashboardAuth(PATHED);
    const login = await auth.login(new Request("https://dashboards.dashfordevs.com/asiro/api/auth/login?next=%2Freports"));
    const set = login.headers.getSetCookie();
    expect(set).toHaveLength(3);
    for (const c of set) {
      expect(c.startsWith("__Secure-dfd_oidc_")).toBe(true);
      expect(c).toContain("; Path=/asiro;");
      expect(c).toContain("HttpOnly");
      expect(c).toContain("Secure");
      expect(c).toContain("SameSite=Lax");
    }
    const state = new URL(login.headers.get("location")!).searchParams.get("state")!;
    tokenFetch([{ access_token: "a", refresh_token: "r", expires_in: 600, id_token: idToken({ sub: "user__1" }) }]);
    const cb = await auth.callback(new Request(`${PATHED.redirectUri}?code=abc&state=${state}`, { headers: { cookie: cookieHeaderFrom(login) } }));
    expect(cb.headers.get("location")).toBe("/asiro/reports");
    const session = cb.headers.getSetCookie().find((c) => c.startsWith("__Secure-dfd_dash_session="))!;
    expect(session).toContain("; Path=/asiro;");
    const req = new Request("https://dashboards.dashfordevs.com/asiro/", { headers: { cookie: cookieHeaderFrom(cb) } });
    expect((await auth.session(req))?.userId).toBe("user__1");
    // Another dashboard's root-path session cookie is not this one's.
    const other = new Request("https://dashboards.dashfordevs.com/asiro/", { headers: { cookie: cookieHeaderFrom(cb).replace("__Secure-dfd_dash_session", "dfd_dash_session") } });
    expect(await auth.session(other)).toBeNull();
  });

  it("keeps the Enter screen, the root and logout under the path", async () => {
    const auth = createDashboardAuth(PATHED);
    const login = await auth.login(new Request("https://dashboards.dashfordevs.com/asiro/api/auth/login"));
    const err = await auth.callback(new Request(`${PATHED.redirectUri}?error=access_denied`, { headers: { cookie: cookieHeaderFrom(login) } }));
    expect(err.headers.get("location")).toBe("/asiro/enter?error=access_denied");
    tokenFetch([]);
    const out = await auth.logout(new Request("https://dashboards.dashfordevs.com/asiro/api/auth/logout"));
    expect(new URL(out.headers.get("location")!).searchParams.get("post_logout_redirect_uri")).toBe("https://dashboards.dashfordevs.com/asiro/");
  });

  it("an explicit basePath wins, and a bad one means the root", () => {
    const set = async (basePath: string) => {
      const auth = createDashboardAuth({ ...PATHED, basePath });
      return (await auth.login(new Request("https://dashboards.dashfordevs.com/x/api/auth/login"))).headers.getSetCookie()[0];
    };
    return Promise.all([
      set("/other/").then((c) => expect(c).toContain("; Path=/other;")),
      set("/../x").then((c) => expect(c).toContain("; Path=/;")),
    ]);
  });

  it("the Enter screen starts sign-in under the path", () => {
    const html = renderToString(createElement(EnterScreen, { name: "Asiro", basePath: "/asiro/", next: "/reports", error: "x" }));
    expect(html).toContain("Try Again");
  });
});
