/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Encrypted session cookie (compact JWE, alg "dir", enc A256GCM) built on node:crypto, plus PKCE and
 * state helpers. Ported from services/shared/dfd-web/auth without the jose dependency.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export const SESSION_COOKIE = "dfd_dash_session";

/** What is sealed inside the cookie. Tokens never leave the server in the clear. */
export type StoredSession = {
  userId: string;
  name: string;
  email: string;
  picture?: string;
  /** Epoch seconds when the access token dies. */
  expiresAt: number;
  access: string;
  refresh: string;
  /** Kept to prove who is leaving at sign-out (id_token_hint). */
  idToken: string;
};

const MAX_AGE = 60 * 60 * 24 * 30;

function b64url(input: Buffer): string {
  return input.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(input: string): Buffer {
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function keyFor(secret: string): Buffer {
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be set to at least 32 characters. It is the key the session cookie is encrypted with.");
  }
  return createHash("sha256").update(secret).digest();
}

export function seal(session: StoredSession, secret: string): string {
  const key = keyFor(secret);
  const header = b64url(Buffer.from(JSON.stringify({ alg: "dir", enc: "A256GCM" })));
  const iv = randomBytes(12);
  const payload = { ...session, exp: Math.floor(Date.now() / 1000) + MAX_AGE };
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(header));
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  // Compact JWE: header . encrypted key (empty for "dir") . iv . ciphertext . tag
  return [header, "", b64url(iv), b64url(ct), b64url(cipher.getAuthTag())].join(".");
}

/** The session, or null for anything tampered, expired or sealed under another secret. */
export function open(token: string, secret: string): StoredSession | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 5) return null;
    const [header, , iv, ct, tag] = parts;
    const decipher = createDecipheriv("aes-256-gcm", keyFor(secret), fromB64url(iv));
    decipher.setAAD(Buffer.from(header));
    decipher.setAuthTag(fromB64url(tag));
    const text = Buffer.concat([decipher.update(fromB64url(ct)), decipher.final()]).toString("utf8");
    const payload = JSON.parse(text) as StoredSession & { exp?: number };
    if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) return null;
    if (!payload.userId || !payload.access) return null;
    return payload;
  } catch {
    return null;
  }
}

export function createPkce() {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

/** Opaque, single use, checked on the way back. This is the CSRF defense. */
export function createState() {
  return b64url(randomBytes(24));
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return undefined;
}

/** A host-only (no Domain), httpOnly, lax Set-Cookie value. `maxAge` 0 deletes it. */
export function cookieHeader(name: string, value: string, opts: { secure: boolean; maxAge: number }): string {
  return (
    `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${opts.maxAge}` +
    (opts.secure ? "; Secure" : "")
  );
}

export const SESSION_MAX_AGE = MAX_AGE;
