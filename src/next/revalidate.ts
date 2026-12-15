/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The route Tag Manager calls when a container is published: checks the signature (X-Dash-Timestamp,
 * X-Dash-Signature = "sha256=" + hex HMAC-SHA256(secret, timestamp + "." + body), 300 s window), then
 * revalidates the "dash-tags" cache tag so the next page render has the new tags.
 */

/** The cache tag every Tag Manager load is stored under. */
export const DASH_TAGS_CACHE_TAG = "dash-tags";
/** How old (or how far ahead) a signed timestamp may be, in seconds. */
export const DASH_TAGS_SIGNATURE_WINDOW = 300;

const encoder = new TextEncoder();

function toHex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (const b of view) out += b.toString(16).padStart(2, "0");
  return out;
}

/** hex HMAC-SHA256(secret, message), with Web Crypto (Edge, Node 19+) or node:crypto (Node 18). */
export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const subtle = (globalThis as any).crypto?.subtle;
  if (subtle) {
    const key = await subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return toHex(await subtle.sign("HMAC", key, encoder.encode(message)));
  }
  const nodeCrypto = await import("node:crypto");
  return nodeCrypto.createHmac("sha256", secret).update(message).digest("hex");
}

/** base64 SHA-256 of a text (a CSP hash source is `'sha256-<this>'`). */
export async function sha256Base64(text: string): Promise<string> {
  const subtle = (globalThis as any).crypto?.subtle;
  if (!subtle) {
    const nodeCrypto = await import("node:crypto");
    return nodeCrypto.createHash("sha256").update(text).digest("base64");
  }
  const bytes = new Uint8Array(await subtle.digest("SHA-256", encoder.encode(text)));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type DashTagsSignatureCheck =
  | { ok: true }
  | { ok: false; status: 401 | 500; error: "missing_secret" | "missing_signature" | "stale_timestamp" | "bad_signature" };

/** Check a Tag Manager publish call. `now` is unix seconds (for tests). */
export async function verifyDashTagsSignature(
  secret: string | undefined | null,
  timestamp: string | null,
  signature: string | null,
  body: string,
  now: number = Math.floor(Date.now() / 1000)
): Promise<DashTagsSignatureCheck> {
  if (!secret) return { ok: false, status: 500, error: "missing_secret" };
  if (!timestamp || !signature) return { ok: false, status: 401, error: "missing_signature" };
  const ts = Number(timestamp);
  if (!/^\d{1,12}$/.test(timestamp.trim()) || !Number.isFinite(ts) || Math.abs(now - ts) > DASH_TAGS_SIGNATURE_WINDOW) {
    return { ok: false, status: 401, error: "stale_timestamp" };
  }
  const expected = "sha256=" + (await hmacSha256Hex(secret, `${timestamp.trim()}.${body}`));
  if (!sameText(signature.trim().toLowerCase(), expected)) return { ok: false, status: 401, error: "bad_signature" };
  return { ok: true };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * A Next.js App Router POST handler for Tag Manager's publish call.
 *
 * @example
 * // app/api/dash-tags/route.ts  (the URL you enter as the container's revalidate URL)
 * import { dashTagsRevalidate } from "dash4devs/next";
 * export const POST = dashTagsRevalidate(process.env.DASH_TAGS_SECRET);
 */
export function dashTagsRevalidate(secret: string | undefined | null): (request: Request) => Promise<Response> {
  return async function POST(request: Request): Promise<Response> {
    let body = "";
    try {
      body = await request.text();
    } catch {
      return json({ error: "unreadable body" }, 400);
    }
    const check = await verifyDashTagsSignature(
      secret,
      request.headers.get("x-dash-timestamp"),
      request.headers.get("x-dash-signature"),
      body
    );
    if (!check.ok) {
      if (check.error === "missing_secret") console.error("[dash4devs] dashTagsRevalidate: no secret configured");
      return json({ error: check.error }, check.status);
    }
    try {
      // @ts-ignore - provided by the Next.js app at runtime
      const { revalidateTag } = await import("next/cache");
      // Next 16: { expire: 0 } expires the entry now (no stale page with the old tags); older Next ignores it.
      revalidateTag(DASH_TAGS_CACHE_TAG, { expire: 0 });
    } catch (e: any) {
      console.error("[dash4devs] dashTagsRevalidate: revalidateTag failed:", e?.message);
      return json({ error: "revalidate_failed" }, 500);
    }
    let version: unknown = null;
    try {
      version = JSON.parse(body)?.version ?? null;
    } catch {
      version = null;
    }
    return json({ revalidated: true, tag: DASH_TAGS_CACHE_TAG, version });
  };
}
