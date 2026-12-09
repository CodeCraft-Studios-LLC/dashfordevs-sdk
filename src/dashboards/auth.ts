/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Sign-in route handlers for a dashboard: Authorization Code with PKCE against accounts, using only Web
 * Request/Response so they drop into Next route files (export const GET = auth.login).
 */

import { SESSION_COOKIE, SESSION_MAX_AGE, cookieHeader, createPkce, createState, open, readCookie, seal } from "./session.js";
import type { StoredSession } from "./session.js";
import { safeLocalPath } from "./safe-path.js";

export type DashboardAuthConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Where post-logout returns to. */
  baseUrl: string;
  /** At least 32 characters. Encrypts the session cookie. */
  sessionSecret: string;
  scopes: string;
};

export type DashSession = {
  userId: string;
  name: string;
  email: string;
  picture?: string;
  /** Epoch seconds when the current access token expires. */
  expiresAt: number;
};

export type DashboardAuth = {
  login(req: Request): Promise<Response>;
  callback(req: Request): Promise<Response>;
  logout(req: Request): Promise<Response>;
  session(req: Request): Promise<DashSession | null>;
  /**
   * The access token, refreshed first when under 60 seconds is left.
   *
   * This does NOT write the rotated session cookie (it only has a Request). Refresh tokens rotate, so
   * an app must refresh in ONE place with accessTokenResult(req) and append its `setCookie` to the
   * response; otherwise the browser keeps a dead refresh token.
   */
  accessToken(req: Request): Promise<string | null>;
  /**
   * Like accessToken, plus the Set-Cookie to send: the rotated session after a refresh, or an expired
   * session cookie when the refresh failed (so session() stops reporting a signed-in user).
   */
  accessTokenResult(req: Request): Promise<{ token: string | null; setCookie: string | null }>;
};

// Transient sign-in cookies. Over https they take the __Host- prefix (Secure, Path=/, no Domain) so a
// sibling *.dashfordevs.com host cannot plant them; plain http localhost cannot set Secure, so it
// keeps the bare names.
const TRANSIENT_AGE = 600;
const REFRESH_WINDOW = 60;

function fromEnv(): DashboardAuthConfig {
  const env = process.env;
  return {
    issuer: env.OIDC_ISSUER ?? "https://accounts.dashfordevs.com/o",
    clientId: env.OIDC_CLIENT_ID ?? "",
    clientSecret: env.OIDC_CLIENT_SECRET ?? "",
    redirectUri: env.OIDC_REDIRECT_URI ?? "",
    baseUrl: env.APP_BASE_URL ?? "",
    sessionSecret: env.SESSION_SECRET ?? "",
    scopes: "openid profile email accounts:profile:read accounts:orgs:read",
  };
}

type TokenResponse = { access_token: string; refresh_token?: string; expires_in: number; id_token?: string };

function claimsOf(idToken: string | undefined): Record<string, unknown> {
  if (!idToken) return {};
  try {
    // Read, not verified: it arrived over TLS straight from the token endpoint in answer to a request
    // authenticated with the client secret, so there is no third party to forge it.
    const body = idToken.split(".")[1];
    return JSON.parse(Buffer.from(body.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  } catch {
    return {};
  }
}

export function createDashboardAuth(overrides: Partial<DashboardAuthConfig> = {}): DashboardAuth {
  const config: DashboardAuthConfig = { ...fromEnv(), ...overrides };
  const issuer = config.issuer.replace(/\/+$/, "");
  const secure = !/^http:\/\/(localhost|127\.0\.0\.1)/.test(config.baseUrl || config.redirectUri);
  const pre = secure ? "__Host-" : "";
  const STATE = `${pre}dfd_oidc_state`;
  const VERIFIER = `${pre}dfd_oidc_verifier`;
  const NEXT = `${pre}dfd_oidc_next`;
  const jar = (name: string, value: string, maxAge: number) => cookieHeader(name, value, { secure, maxAge });

  function redirect(location: string, cookies: string[] = [], status = 302): Response {
    const headers = new Headers({ Location: location });
    for (const c of cookies) headers.append("Set-Cookie", c);
    return new Response(null, { status, headers });
  }

  function clearTransient(): string[] {
    return [STATE, VERIFIER, NEXT].map((n) => jar(n, "", 0));
  }

  async function postToken(body: URLSearchParams): Promise<TokenResponse> {
    const response = await fetch(`${issuer}/token/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: "Basic " + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64"),
      },
      body,
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`token endpoint ${response.status}`);
    return (await response.json()) as TokenResponse;
  }

  function storedFrom(tokens: TokenResponse, previous: StoredSession | null): StoredSession {
    const claims = claimsOf(tokens.id_token);
    if (
      typeof tokens.access_token !== "string" ||
      !tokens.access_token ||
      typeof tokens.expires_in !== "number" ||
      !Number.isFinite(tokens.expires_in) ||
      !(typeof claims.sub === "string" ? claims.sub : previous?.userId)
    ) {
      throw new Error("invalid token response");
    }
    return {
      userId: String(claims.sub ?? previous?.userId ?? ""),
      name: String(claims.name ?? previous?.name ?? ""),
      email: String(claims.email ?? previous?.email ?? ""),
      picture: (claims.picture as string | undefined) || previous?.picture || undefined,
      expiresAt: Math.floor(Date.now() / 1000) + tokens.expires_in,
      access: tokens.access_token,
      refresh: tokens.refresh_token ?? previous?.refresh ?? "",
      idToken: tokens.id_token ?? previous?.idToken ?? "",
    };
  }

  const toPublic = (s: StoredSession): DashSession => ({
    userId: s.userId,
    name: s.name,
    email: s.email,
    ...(s.picture ? { picture: s.picture } : {}),
    expiresAt: s.expiresAt,
  });

  function stored(req: Request): StoredSession | null {
    const token = readCookie(req, SESSION_COOKIE);
    return token ? open(token, config.sessionSecret) : null;
  }

  // Refresh tokens rotate. A browser can fire several requests with the same stale cookie before it
  // sees the new one; without this every request after the first would spend a dead refresh token.
  const rotated = new Map<string, { session: StoredSession; at: number }>();
  const inflight = new Map<string, Promise<StoredSession>>();

  async function refreshed(session: StoredSession): Promise<StoredSession> {
    const now = Date.now();
    for (const [k, v] of rotated) if (now - v.at > 120_000) rotated.delete(k);
    const cached = rotated.get(session.refresh);
    if (cached) return cached.session;
    let pending = inflight.get(session.refresh);
    if (!pending) {
      pending = postToken(new URLSearchParams({ grant_type: "refresh_token", refresh_token: session.refresh }))
        .then((tokens) => {
          const next = storedFrom(tokens, session);
          rotated.set(session.refresh, { session: next, at: Date.now() });
          return next;
        })
        .finally(() => inflight.delete(session.refresh));
      inflight.set(session.refresh, pending);
    }
    return pending;
  }

  const auth: DashboardAuth = {
    async login(req) {
      const url = new URL(req.url);
      // A path on this site only. A `next` that can name another origin is an open redirect.
      const next = safeLocalPath(url.searchParams.get("next"));
      const state = createState();
      const { verifier, challenge } = createPkce();
      const params = new URLSearchParams({
        response_type: "code",
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        scope: config.scopes,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      });
      return redirect(`${issuer}/authorize/?${params}`, [
        jar(STATE, state, TRANSIENT_AGE),
        jar(VERIFIER, verifier, TRANSIENT_AGE),
        jar(NEXT, next, TRANSIENT_AGE),
      ]);
    },

    async callback(req) {
      const url = new URL(req.url);
      const expected = readCookie(req, STATE);
      const verifier = readCookie(req, VERIFIER);
      const next = safeLocalPath(readCookie(req, NEXT));
      const clear = clearTransient();
      const fail = (reason: string, status: number) =>
        new Response(JSON.stringify({ error: reason }), {
          status,
          headers: (() => {
            const h = new Headers({ "Content-Type": "application/json" });
            for (const c of clear) h.append("Set-Cookie", c);
            return h;
          })(),
        });

      // To the Enter screen, which stops and offers Try Again when it gets an error. Sending it to `/`
      // would go back to /enter, which starts sign-in again: a loop while accounts keeps refusing.
      const providerError = url.searchParams.get("error");
      if (providerError) {
        const params = new URLSearchParams({ error: providerError });
        if (next !== "/") params.set("next", next);
        return redirect(`/enter?${params}`, clear);
      }

      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (!code || !state || !verifier || !expected) return fail("incomplete", 400);
      // A mismatch means this callback is not the one this browser started: the CSRF state exists for.
      if (state !== expected) return fail("state_mismatch", 400);

      let session: StoredSession;
      try {
        session = storedFrom(
          await postToken(
            new URLSearchParams({
              grant_type: "authorization_code",
              code,
              redirect_uri: config.redirectUri,
              code_verifier: verifier,
            }),
          ),
          null,
        );
      } catch {
        return fail("exchange_failed", 502);
      }
      return redirect(next, [...clear, jar(SESSION_COOKIE, seal(session, config.sessionSecret), SESSION_MAX_AGE)]);
    },

    async logout(req) {
      const session = stored(req);
      const clear = jar(SESSION_COOKIE, "", 0);
      const status = req.method === "GET" ? 302 : 303;

      let endpoint: string | null = null;
      try {
        const response = await fetch(`${issuer}/.well-known/openid-configuration/`, { cache: "no-store" });
        const doc = response.ok ? await response.json() : null;
        endpoint = typeof doc?.end_session_endpoint === "string" ? doc.end_session_endpoint : null;
      } catch {
        endpoint = null;
      }
      // No end-session endpoint: this dashboard is signed out and accounts is not. Go home.
      if (!endpoint) return redirect("/", [clear], status);

      const target = new URL(endpoint);
      // Accounts registers `https://<host>/` and compares the path exactly, so the bare origin fails.
      if (config.baseUrl) target.searchParams.set("post_logout_redirect_uri", new URL("/", config.baseUrl).href);
      target.searchParams.set("client_id", config.clientId);
      if (session?.idToken) target.searchParams.set("id_token_hint", session.idToken);
      return redirect(target.toString(), [clear], status);
    },

    async session(req) {
      const s = stored(req);
      return s ? toPublic(s) : null;
    },

    async accessTokenResult(req) {
      const s = stored(req);
      if (!s) return { token: null, setCookie: null };
      if (s.expiresAt - Math.floor(Date.now() / 1000) >= REFRESH_WINDOW) return { token: s.access, setCookie: null };
      try {
        const next = await refreshed(s);
        return { token: next.access, setCookie: jar(SESSION_COOKIE, seal(next, config.sessionSecret), SESSION_MAX_AGE) };
      } catch {
        return { token: null, setCookie: jar(SESSION_COOKIE, "", 0) };
      }
    },

    async accessToken(req) {
      return (await auth.accessTokenResult(req)).token;
    },
  };
  return auth;
}
