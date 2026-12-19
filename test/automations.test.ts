/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * 0.4.5: dash4devs/server and DashForDevs automations (client dashboards, DFD31). emit / declare / manifest go to
 * papi with the secret key and an Idempotency-Key; verifyAutomationSignature / verifyAutomationCall check a Call
 * Dashboard request the way automations signs it (hooks/dispatch.py sign: HMAC-SHA256 over "<t>.<body>").
 */

import { createHmac } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { ROOT } from "./helpers";

/** Records every request (all headers, lowercased) and answers `status` with `body`. */
function recorder(answer: () => { status: number; body: unknown }) {
  const calls: Array<{ method: string; url: string; headers: Record<string, string>; body: any }> = [];
  const fetchMock = async (url: any, init: any = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => (headers[k] = v));
    calls.push({ method: String(init.method || "GET").toUpperCase(), url: String(url), headers,
                 body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
    const { status, body } = answer();
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchMock };
}

const SK = "sk_live_" + "c".repeat(43);
const SECRET = "dshwh_" + "5e".repeat(32);
const ORG = "org__client0001";
const DASH = "dsh__asiro0001";
const load = () => import(pathToFileURL(path.join(ROOT, "dist/server/index.js")).href);

function callBody(over: Record<string, unknown> = {}): string {
  const body: Record<string, unknown> = {
    action: "visit.reschedule", dashboard_id: DASH, data: { visit_id: "vis__1" }, flow_id: "wf__1",
    id: "dcall_" + "a".repeat(32), idempotency_key: "run_1:node_1", organization_id: ORG, run_id: "run_1",
    sent_at: "2026-12-19T12:00:00+00:00", ...over,
  };
  return JSON.stringify(body);
}

function sign(raw: string, secret = SECRET, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=` + createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
}

afterEach(() => {
  delete process.env.DASHBOARD_ID;
  delete process.env.DFD_ORG_ID;
  delete process.env.DFD_AUTOMATIONS_SECRET;
});

describe("dash.automations", () => {
  it("emit posts the event to papi with the secret key and the idempotency key", async () => {
    const { createServerClient } = await load();
    const { calls, fetchMock } = recorder(() => ({ status: 202, body: { id: "dshevt_1", runs: 2, duplicate: false } }));
    process.env.DASHBOARD_ID = DASH;
    const dash = createServerClient({ apiKey: SK, fetch: fetchMock });
    const answer = await dash.automations.emit("client.created", { client_id: "cli_1" }, { idempotencyKey: "client-cli_1" });
    expect(answer.runs).toBe(2);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://papi.dashfordevs.com/automations/v1/dashboard-events");
    expect(calls[0].headers["x-api-key"]).toBe(SK);
    expect(calls[0].headers["idempotency-key"]).toBe("client-cli_1");
    expect(calls[0].body).toEqual({ event: "client.created", data: { client_id: "cli_1" }, dashboard: DASH });
  });

  it("a random idempotency key when none is given; bad names and data never leave", async () => {
    const { createServerClient } = await load();
    const { calls, fetchMock } = recorder(() => ({ status: 202, body: {} }));
    const dash = createServerClient({ apiKey: SK, fetch: fetchMock });
    await dash.automations.emit("visit.missed");
    expect(calls[0].headers["idempotency-key"]).toMatch(/^evt-[0-9a-f]{32}$/);
    expect(calls[0].body).toEqual({ event: "visit.missed", data: {} });
    await expect(dash.automations.emit("Visit Missed", {})).rejects.toThrow(/not an event name/);
    await expect(dash.automations.emit("visit.missed", [] as any)).rejects.toThrow(/object/);
    expect(calls).toHaveLength(1);
  });

  it("a HIPAA refusal keeps automations' code and the field names", async () => {
    const { createServerClient } = await load();
    const { fetchMock } = recorder(() => ({
      status: 422,
      body: { error: "HIPAA is on", code: "phi_not_allowed", fields: ["client_name"] },
    }));
    const dash = createServerClient({ apiKey: SK, fetch: fetchMock, retries: 0 } as any);
    const err = await dash.automations.emit("client.created", { client_name: "x" }).catch((e: any) => e);
    expect(err.status).toBe(422);
    expect(err.code).toBe("phi_not_allowed");
    expect(err.details.fields).toEqual(["client_name"]);
  });

  it("declare and manifest", async () => {
    const { createServerClient } = await load();
    const { calls, fetchMock } = recorder(() => ({ status: 200, body: { events: [], actions: [] } }));
    const dash = createServerClient({ apiKey: SK, fetch: fetchMock });
    await dash.automations.declare({ events: ["client.created"], actions: [{ name: "visit.reschedule" }] }, { dashboard: "asiro" });
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].url).toBe("https://papi.dashfordevs.com/automations/v1/dashboard-manifest");
    expect(calls[0].body).toEqual({ events: ["client.created"], actions: [{ name: "visit.reschedule" }], dashboard: "asiro" });
    await dash.automations.manifest({ dashboard: "asiro" });
    expect(calls[1].method).toBe("GET");
    expect(calls[1].url).toBe("https://papi.dashfordevs.com/automations/v1/dashboard-manifest?dashboard=asiro");
  });
});

describe("verifyAutomationSignature / verifyAutomationCall", () => {
  it("accepts automations' signature and refuses a wrong, stale or altered one", async () => {
    const { verifyAutomationSignature } = await load();
    const raw = callBody();
    expect(await verifyAutomationSignature(raw, sign(raw), { secret: SECRET })).toBe(true);
    expect(await verifyAutomationSignature(new TextEncoder().encode(raw), sign(raw), { secret: SECRET })).toBe(true);
    expect(await verifyAutomationSignature(raw, sign(raw, "dshwh_wrong"), { secret: SECRET })).toBe(false);
    expect(await verifyAutomationSignature(raw + " ", sign(raw), { secret: SECRET })).toBe(false);
    const old = Math.floor(Date.now() / 1000) - 301;
    expect(await verifyAutomationSignature(raw, sign(raw, SECRET, old), { secret: SECRET })).toBe(false);
    expect(await verifyAutomationSignature(raw, sign(raw, SECRET, 1000), { secret: SECRET, now: 1100 })).toBe(true);
    expect(await verifyAutomationSignature(raw, "", { secret: SECRET })).toBe(false);
    expect(await verifyAutomationSignature(raw, "t=x,v1=00", { secret: SECRET })).toBe(false);
    // No secret anywhere: never true.
    expect(await verifyAutomationSignature(raw, sign(raw, ""), {})).toBe(false);
  });

  it("reads DFD_AUTOMATIONS_SECRET, DASHBOARD_ID and DFD_ORG_ID, and checks the signed action and ids", async () => {
    const { verifyAutomationCall } = await load();
    process.env.DFD_AUTOMATIONS_SECRET = SECRET;
    process.env.DASHBOARD_ID = DASH;
    process.env.DFD_ORG_ID = ORG;
    const raw = callBody();
    const call = await verifyAutomationCall(raw, sign(raw), { action: "visit.reschedule" });
    expect(call?.data).toEqual({ visit_id: "vis__1" });
    expect(call?.idempotency_key).toBe("run_1:node_1");
    expect(await verifyAutomationCall(raw, sign(raw), { action: "visit.cancel" })).toBeNull();
    const other = callBody({ dashboard_id: "dsh__other" });
    expect(await verifyAutomationCall(other, sign(other), { action: "visit.reschedule" })).toBeNull();
    const theirs = callBody({ organization_id: "org__other" });
    expect(await verifyAutomationCall(theirs, sign(theirs), { action: "visit.reschedule" })).toBeNull();
    const noNonce = callBody({ id: "x" });
    expect(await verifyAutomationCall(noNonce, sign(noNonce), { action: "visit.reschedule" })).toBeNull();
  });

  it("the browser stub refuses these too", async () => {
    await expect(import(pathToFileURL(path.join(ROOT, "dist/server/browser.js")).href)).rejects.toThrow(/server-only/);
  });
});
