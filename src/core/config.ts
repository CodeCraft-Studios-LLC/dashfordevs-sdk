/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Decides which API host the client talks to: always papi, while still accepting older 0.1.x and 2.0
 * target, apiBase and baseURL settings.
 */

/**
 * Which DashForDevs API host the client talks to: papi, always.
 *
 *   papi  https://papi.dashfordevs.com   the DashForDevs public API
 *
 * Since 2.1 the SDK talks only to papi. Settings written for 0.1.x and 2.0
 * still work and still decide nothing else:
 *
 *   - `target: "production"` (and DASH4DEVS_TARGET=production) means papi.
 *   - a base URL on api.dashfordevs.com (the old host, as most stores have in
 *     NEXT_PUBLIC_DEVDASH_API_URL) is rewritten to papi, path kept.
 *   - a base URL on localhost / 127.0.0.1 / *.localhost is kept, for running
 *     against a papi on your own machine.
 *   - any other base URL is ignored, with a warning, and papi is used.
 *
 * In order, the first that is set is considered: `baseURL`, `apiBase`,
 * `target`, DASH4DEVS_API_URL / NEXT_PUBLIC_DASH4DEVS_API_URL,
 * DASH4DEVS_TARGET / NEXT_PUBLIC_DASH4DEVS_TARGET, then papi.
 */

import { readEnv } from "./env.js";

/** "production" is kept as a name for compatibility; it is papi. */
export type ApiTarget = "production" | "papi";

export const PAPI_BASE = "https://papi.dashfordevs.com";

export const API_TARGETS: Readonly<Record<ApiTarget, string>> = Object.freeze({
  production: PAPI_BASE,
  papi: PAPI_BASE,
});

export const DEFAULT_API_BASE = PAPI_BASE;

/** The DashForDevs image CDN. Media served by papi lives under /content/. */
export const CDN_BASE = "https://cdn.dashfordevs.com";

export interface ApiBaseOptions {
  baseURL?: string;
  apiBase?: string;
  target?: ApiTarget | string;
}

function stripSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/i;
const OLD_HOST = /^api\.dashfordevs\.com$/i;
const warned = new Set<string>();

/**
 * Any configured URL, as the URL the SDK will actually use: papi, or a local
 * papi. Never another host.
 */
export function toPapi(url: string): string {
  const clean = stripSlash(url.trim());
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return PAPI_BASE;
  }
  if (LOCAL_HOST.test(parsed.hostname)) return clean;
  if (parsed.hostname.toLowerCase() === "papi.dashfordevs.com") return stripSlash(`${PAPI_BASE}${parsed.pathname}`);
  if (OLD_HOST.test(parsed.hostname)) return stripSlash(`${PAPI_BASE}${parsed.pathname}`);
  if (!warned.has(parsed.host)) {
    warned.add(parsed.host);
    try {
      console.warn(`dash4devs: ${parsed.host} is not papi; using ${PAPI_BASE}. The SDK talks only to papi.`);
    } catch {
      /* no console */
    }
  }
  return PAPI_BASE;
}

export function targetToBase(target: string): string {
  const key = String(target).trim().toLowerCase();
  if (["production", "prod", "api", "papi", "public"].includes(key)) return PAPI_BASE;
  throw new Error(`dash4devs: unknown target "${target}". The SDK talks only to papi (${PAPI_BASE}).`);
}

/**
 * Next.js inlines NEXT_PUBLIC_* only when written literally, so each public
 * name is read here explicitly. On the server these are plain env reads.
 */
function publicEnvApiUrl(): string | undefined {
  try {
    const v = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_DASH4DEVS_API_URL : undefined;
    return v && v.trim() ? v.trim() : undefined;
  } catch {
    return undefined;
  }
}

function publicEnvTarget(): string | undefined {
  try {
    const v = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_DASH4DEVS_TARGET : undefined;
    return v && v.trim() ? v.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Resolve the API base URL from options and environment (see the module comment for the order). */
export function resolveApiBase(options: ApiBaseOptions = {}): string {
  if (options.baseURL) return toPapi(options.baseURL);
  if (options.apiBase) return toPapi(options.apiBase);
  if (options.target) return targetToBase(options.target);

  const envUrl = readEnv("DASH4DEVS_API_URL") || publicEnvApiUrl();
  if (envUrl) return toPapi(envUrl);

  const envTarget = readEnv("DASH4DEVS_TARGET") || publicEnvTarget();
  if (envTarget) return targetToBase(envTarget);

  return DEFAULT_API_BASE;
}

/**
 * The website this site is, in an organization that runs several: its domain or its id. The `website` option, else
 * NEXT_PUBLIC_DFD_WEBSITE; null when neither is set, and `website: ""` or `null` turns the variable off.
 */
export function resolveWebsite(option?: string | null): string | null {
  let value = option;
  if (value === undefined) {
    try {
      // Written out, so Next.js puts the value in the browser bundle.
      value = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_DFD_WEBSITE : undefined;
    } catch {
      value = undefined;
    }
  }
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * The URL of a read whose answer depends on the website (blog, page groups, legal documents, sitemap). With no
 * website it is returned as it is. The website is in the URL, so nothing that caches by URL (Next's Data Cache)
 * can mix two websites' answers.
 */
export function forWebsite(client: { website: string | null }, url: string): string {
  if (!client.website) return url;
  return `${url}${url.includes("?") ? "&" : "?"}website=${encodeURIComponent(client.website)}`;
}

/** "papi" for papi, "custom" for a local papi. */
export function describeApiBase(base: string): ApiTarget | "custom" {
  return stripSlash(base).startsWith(PAPI_BASE) ? "papi" : "custom";
}
