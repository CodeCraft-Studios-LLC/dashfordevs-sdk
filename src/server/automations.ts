/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * DashForDevs automations and a client dashboard's backend (DFD31), both ways. Server only: it sends the
 * organization's SECRET key, and checks requests with the dashboard's own Call Dashboard secret.
 */

import { withServerCode } from "../core/errors.js";
import { readEnv } from "../core/env.js";
import type { DashClient } from "../client.js";

/** "client.created", "visit.missed": lowercase words joined by dots (at most four, 60 characters). */
const EVENT_NAME = /^[a-z][a-z0-9_]{0,39}(?:\.[a-z][a-z0-9_]{0,39}){0,3}$/;

export interface EmitOptions {
  /**
   * One per event: sent twice (a retry, a double click), it starts nothing twice. Defaults to a random one,
   * which protects nothing; pass your own (`client-${client.id}-created`).
   */
  idempotencyKey?: string;
  /** The dashboard's path id or id (dsh__...). Defaults to DASHBOARD_ID, else the dashboard whose key this is. */
  dashboard?: string;
  /** When it happened (ISO 8601), if not now. */
  occurredAt?: string;
}

export interface EmitResult {
  id: string;
  event: string;
  /** "dashboard.<slug>.<event>": the trigger flows start on. */
  trigger_type: string;
  dashboard: { id: string; slug: string };
  /** How many flows started. */
  runs: number;
  /** True when this idempotency key was already applied (nothing started). */
  duplicate: boolean;
  /** The field names automations saw (never values). */
  fields?: string[];
}

export interface DeclaredItem {
  name: string;
  description?: string;
  /** Field name -> JSON type ("string", "number", "boolean", "object", "array", "null"). */
  fields?: Record<string, string>;
}

export interface DashboardManifest {
  dashboard: { id: string; slug: string; name: string };
  events: Array<{
    name: string;
    trigger_type: string;
    count: number;
    last_seen_at: string | null;
    declared: boolean;
    description: string;
    fields: Record<string, string>;
  }>;
  actions: DeclaredItem[];
  declared_at: string | null;
}

function randomKey(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return "evt-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * `dash.automations` on the server client: a dashboard's own events (flows start on them) and its manifest.
 *
 *   const dash = createServerClient();
 *   await dash.automations.emit("client.created", { client_id: client.id, plan: "weekly" },
 *     { idempotencyKey: `client-${client.id}-created` });
 *
 * Send ids and plain business fields. For an organization with HIPAA on, ids only: anything else is refused
 * (DashApiError status 422, code `phi_not_allowed`, `details.fields` names them).
 */
export class AutomationsModule {
  constructor(private readonly client: DashClient) {}

  private _dashboard(given?: string): string | undefined {
    return given || readEnv("DASHBOARD_ID");
  }

  /** Send one event to automations. Flows on "<dashboard>: <event>" start. */
  emit(event: string, data: Record<string, unknown> = {}, options: EmitOptions = {}): Promise<EmitResult> {
    if (typeof event !== "string" || event.length > 60 || !EVENT_NAME.test(event)) {
      return Promise.reject(
        new TypeError(`dash.automations.emit: "${String(event).slice(0, 80)}" is not an event name (like client.created).`),
      );
    }
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      return Promise.reject(new TypeError("dash.automations.emit: data must be an object."));
    }
    const body: Record<string, unknown> = { event, data };
    const dashboard = this._dashboard(options.dashboard);
    if (dashboard) body.dashboard = dashboard;
    if (options.occurredAt) body.occurred_at = options.occurredAt;
    return this.client
      ._fetch<EmitResult>(`${this.client.baseURL}/automations/v1/dashboard-events`, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Idempotency-Key": options.idempotencyKey || randomKey() },
      })
      .catch((err: unknown) => {
        throw withServerCode(err);
      });
  }

  /** What automations knows of this dashboard: the events it sent or declared, and its actions. */
  manifest(options: { dashboard?: string } = {}): Promise<DashboardManifest> {
    const dashboard = this._dashboard(options.dashboard);
    const query = dashboard ? `?dashboard=${encodeURIComponent(dashboard)}` : "";
    return this.client
      ._fetch<DashboardManifest>(`${this.client.baseURL}/automations/v1/dashboard-manifest${query}`)
      .catch((err: unknown) => {
        throw withServerCode(err);
      });
  }

  /**
   * Declare the events this dashboard sends (listed in the flow editor before the first one arrives) and the
   * actions a Call Dashboard step may ask of it. Replaces the previous declaration.
   */
  declare(
    manifest: { events?: Array<DeclaredItem | string>; actions?: Array<DeclaredItem | string> },
    options: { dashboard?: string } = {},
  ): Promise<DashboardManifest & { declared: { events: number; actions: number } }> {
    const body: Record<string, unknown> = { events: manifest.events ?? [], actions: manifest.actions ?? [] };
    const dashboard = this._dashboard(options.dashboard);
    if (dashboard) body.dashboard = dashboard;
    return this.client
      ._fetch(`${this.client.baseURL}/automations/v1/dashboard-manifest`, {
        method: "PUT",
        body: JSON.stringify(body),
      })
      .catch((err: unknown) => {
        throw withServerCode(err);
      });
  }
}

// ---------------------------------------------------------------------------
// Call Dashboard: checking automations' request on the dashboard's backend
// ---------------------------------------------------------------------------

/** The body automations signs and sends to POST <dashboard>/api/automations/<action>. */
export interface AutomationCall {
  /** The delivery id: a fresh nonce per request. Refuse one you have seen. */
  id: string;
  action: string;
  dashboard_id: string;
  organization_id: string;
  data: Record<string, unknown>;
  flow_id: string;
  run_id: string;
  /** The same for every retry of one step: run your action once per key. */
  idempotency_key: string;
  sent_at: string;
}

export interface VerifyOptions {
  /** The dashboard's Call Dashboard secret. Defaults to DFD_AUTOMATIONS_SECRET. */
  secret?: string;
  /** How old a signature may be, in seconds (default 300). */
  toleranceSeconds?: number;
  /** For tests: the current time in seconds. */
  now?: number;
}

async function hmacHex(secret: string, message: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("dash4devs/server: WebCrypto (crypto.subtle) is not available in this runtime.");
  const key = await subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = new Uint8Array(await subtle.sign("HMAC", key, message as BufferSource));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Equal strings, compared without stopping at the first difference. */
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/**
 * True when `signature` (the `X-Dash4Devs-Signature` header, `t=<unix>,v1=<hex>`) is a fresh HMAC-SHA256 of the
 * RAW request body with the dashboard's secret. Read the body as text or bytes before parsing it.
 *
 *   const raw = await req.text();
 *   if (!(await verifyAutomationSignature(raw, req.headers.get("x-dash4devs-signature")))) return 401;
 */
export async function verifyAutomationSignature(
  rawBody: string | Uint8Array,
  signature: string | null | undefined,
  options: VerifyOptions = {},
): Promise<boolean> {
  const secret = options.secret ?? readEnv("DFD_AUTOMATIONS_SECRET") ?? "";
  if (!secret || !signature) return false;
  const parts: Record<string, string> = {};
  for (const piece of signature.split(",")) {
    const at = piece.indexOf("=");
    if (at > 0) parts[piece.slice(0, at).trim()] = piece.slice(at + 1).trim();
  }
  const stamp = Number(parts.t);
  if (!Number.isInteger(stamp)) return false;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - stamp) > (options.toleranceSeconds ?? 300)) return false;
  const bytes = typeof rawBody === "string" ? new TextEncoder().encode(rawBody) : rawBody;
  const message = new Uint8Array(String(stamp).length + 1 + bytes.length);
  message.set(new TextEncoder().encode(`${stamp}.`), 0);
  message.set(bytes, String(stamp).length + 1);
  return sameText(await hmacHex(secret, message), parts.v1 || "");
}

/**
 * Check a whole Call Dashboard request and parse it: the signature (above), then that the signed body is for
 * `expect.action` (the action in your URL), this dashboard (`expect.dashboardId`, default DASHBOARD_ID) and this
 * organization (`expect.organizationId`, default DFD_ORG_ID). Null when anything is off. You still refuse a
 * delivery `id` you have seen and run once per `idempotency_key`.
 */
export async function verifyAutomationCall(
  rawBody: string | Uint8Array,
  signature: string | null | undefined,
  expect: { action: string; dashboardId?: string; organizationId?: string } & VerifyOptions,
): Promise<AutomationCall | null> {
  if (!(await verifyAutomationSignature(rawBody, signature, expect))) return null;
  let body: any;
  try {
    body = JSON.parse(typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody));
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const dashboardId = expect.dashboardId ?? readEnv("DASHBOARD_ID");
  const organizationId = expect.organizationId ?? readEnv("DFD_ORG_ID");
  if (body.action !== expect.action) return null;
  if (dashboardId && body.dashboard_id !== dashboardId) return null;
  if (!organizationId || body.organization_id !== organizationId) return null;
  if (typeof body.id !== "string" || !/^dcall_[0-9a-f]{32}$/.test(body.id)) return null;
  if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) body.data = {};
  return body as AutomationCall;
}
