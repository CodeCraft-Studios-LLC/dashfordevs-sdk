/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Where the SDK may send its key: path segments are encoded, dot segments are refused, and only papi (or a
 * papi on this machine) ever receives X-API-Key or a customer's token.
 */

import { DashApiError } from "./errors.js";

/**
 * One path segment, encoded. An id that came from a URL, a form or a cookie can hold `/`, `?`, `#` or
 * `..`; written raw into a path it could move the request to another papi route, which on a server
 * holding a secret key is an admin route.
 */
export function seg(value: unknown): string {
  return encodeURIComponent(String(value ?? ""));
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/i;
// The hosts a key may go to besides the client's own base URL: papi, and the old API host older
// storefronts still name in their own `_fetch` calls (both ours).
const DASH_HOSTS = new Set(["papi.dashfordevs.com", "api.dashfordevs.com"]);

/** The raw path of a URL string, before any parser folds `..` away. */
function rawPath(url: string): string {
  let rest = url;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(rest);
  if (scheme) {
    rest = rest.slice(scheme[0].length);
    const slash = rest.search(/[/?#]/);
    rest = slash === -1 ? "" : rest.slice(slash);
  }
  return rest.split(/[?#]/)[0];
}

function hasDotSegment(path: string): boolean {
  for (const part of path.split("/")) {
    let decoded = part;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      /* not valid percent-encoding: compare it as written */
    }
    // An encoded slash or backslash makes more segments once a server decodes the path: check those too
    // (`..%2F..%2Fadmin` is three segments, two of them `..`).
    if (decoded.split(/[/\\]/).some((piece) => piece === "." || piece === "..")) return true;
  }
  return false;
}

function refuse(message: string, code: string, method: string, url: string): never {
  throw new DashApiError({ message, status: 0, code, method, url, retryable: false });
}

/**
 * Throws (before anything is sent) when `url` is not a request this client may sign with its key:
 * another host, plain http to anything but this machine, or a path with `.` / `..` / encoded-slash
 * segments. Relative URLs are left alone (in a browser they go to the page's own site).
 */
export function assertSafeTarget(baseURL: string, url: string, method: string): void {
  if (typeof url !== "string" || !url) refuse("dash4devs: request URL is empty", "invalid_url", method, "");
  if (hasDotSegment(rawPath(url))) {
    refuse("dash4devs: refused a request path with '.' or '..' segments", "invalid_path", method, url);
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    if (url.startsWith("//")) refuse("dash4devs: refused a protocol-relative URL", "foreign_host", method, url);
    return;
  }
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return refuse("dash4devs: request URL is not valid", "invalid_url", method, url);
  }
  let base: URL | null = null;
  try {
    base = new URL(baseURL);
  } catch {
    base = null;
  }
  const host = target.hostname.toLowerCase();
  const local = LOCAL_HOST.test(host);
  if (target.username || target.password) refuse("dash4devs: refused a URL with credentials in it", "foreign_host", method, url);
  if (target.protocol !== "https:" && !(target.protocol === "http:" && local)) {
    refuse("dash4devs: refused a non-HTTPS request (only a papi on this machine may use http)", "insecure_url", method, url);
  }
  if (base && target.origin === base.origin) return;
  if (local || DASH_HOSTS.has(host)) return;
  refuse(
    `dash4devs: refused to send the API key to ${target.host}. The SDK talks only to papi (${baseURL}).`,
    "foreign_host",
    method,
    url
  );
}

/** Same text, compared without stopping at the first difference (only the length can be timed). */
export function sameText(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
