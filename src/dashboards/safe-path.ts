/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Same-site path check shared by the sign-in handlers and the Enter screen. No Node imports, so it is
 * safe in a browser bundle.
 */

const PROBE = "https://local.invalid";

/**
 * `path` if it is a path on this site, else `fallback`. Prefix checks are not enough (`/\evil.com`,
 * tabs inside `//`), so the path is resolved the way a browser resolves a Location against a probe
 * origin and kept only if it stays on that origin.
 */
export function safeLocalPath(path: string | null | undefined, fallback = "/"): string {
  if (typeof path !== "string" || !path.startsWith("/")) return fallback;
  // eslint-disable-next-line no-control-regex
  if (path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) return fallback;
  try {
    const url = new URL(path, PROBE);
    if (url.origin !== PROBE) return fallback;
    const rebuilt = `${url.pathname}${url.search}${url.hash}`;
    return rebuilt.startsWith("//") ? fallback : rebuilt;
  } catch {
    return fallback;
  }
}
