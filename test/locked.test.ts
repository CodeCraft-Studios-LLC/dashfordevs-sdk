/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * A locked organization: papi puts `X-DFD-Org-Locked: 1` on every answer (errors too)
 * and `organization.is_locked` in its ping. In a browser the visitor goes to dashfordevs.com.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadV2, recorder } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

const LOCKED = { "X-DFD-Org-Locked": "1" };
const HOME = "https://dashfordevs.com/";

/** The browser is set after the client is built, so its start-up ping stays out. */
function client(answer: any, hostname: string | null = "nuveviahealth.com") {
  const { fetchMock } = recorder(() => answer);
  const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
  const replace = vi.fn();
  if (hostname) (globalThis as any).window = { location: { pathname: "/", hostname, replace } };
  return { d, replace, fetchMock };
}

afterEach(() => {
  delete (globalThis as any).window;
  delete (globalThis as any).XMLHttpRequest;
});

describe("a locked organization's site", () => {
  it("leaves on any successful answer that carries the header", async () => {
    const { d, replace } = client({ body: { global: {} }, headers: LOCKED });
    await d.getGlobalData();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(HOME);
  });

  it.each([400, 401, 403, 404, 500])("leaves on a %i answer, and the call still rejects", async (status) => {
    const { d, replace } = client({ status, body: { error: "nope" }, headers: LOCKED });
    await expect(d.getGlobalData()).rejects.toMatchObject({ status });
    expect(replace).toHaveBeenCalledWith(HOME);
  });

  it("does not wait out the retries of a 503", async () => {
    const { d, replace, fetchMock } = client({ status: 503, body: {}, headers: LOCKED });
    await expect(d.getGlobalData()).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(HOME);
  });

  it("leaves when only the ping's body says it (a papi without the header)", async () => {
    const { d, replace } = client({ body: { status: "ok", organization: { is_locked: true } } });
    await d._checkLockStatus();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(HOME);
  });

  it("checkHealth() reports it and leaves, on an error answer too", async () => {
    for (const answer of [{ body: { status: "ok" } }, { status: 401, body: {} }, { status: 500, body: {} }]) {
      const { d, replace } = client({ ...answer, headers: LOCKED });
      expect((await d.checkHealth()).locked).toBe(true);
      expect(replace).toHaveBeenCalledWith(HOME);
    }
  });

  it("analytics and uploads are checked too", async () => {
    const a = client({ body: { ok: true }, headers: LOCKED });
    a.d.insights._queue.push({ type: "pageview" });
    a.d.insights.getVisitorId = () => "v";
    a.d.insights.getSessionId = () => "s";
    a.d.insights.getAttribution = () => ({});
    a.d.insights.flush();
    await vi.waitFor(() => expect(a.replace).toHaveBeenCalledWith(HOME));

    const file = new File(["x"], "a.pdf");
    const viaFetch = client({ body: { url: "u" }, headers: LOCKED });
    await viaFetch.d.upload.file(file);
    expect(viaFetch.replace).toHaveBeenCalledWith(HOME);

    const viaXhr = client({ body: {} });
    (globalThis as any).XMLHttpRequest = class {
      upload = { addEventListener() {} };
      status = 200;
      responseText = '{"url":"u"}';
      on: Record<string, () => void> = {};
      addEventListener(name: string, fn: () => void) {
        this.on[name] = fn;
      }
      open() {}
      setRequestHeader() {}
      getResponseHeader(name: string) {
        return name === "x-dfd-org-locked" ? "1" : null;
      }
      send() {
        this.on.load();
      }
    };
    await viaXhr.d.upload.file(file);
    expect(viaXhr.replace).toHaveBeenCalledWith(HOME);
  });

  it("a client site on a platform address leaves like any other", async () => {
    const { d, replace } = client({ body: {}, headers: LOCKED }, "vios.apps.dashfordevs.com");
    await d.getGlobalData();
    expect(replace).toHaveBeenCalledWith(HOME);
  });

  it.each(["dashfordevs.com", "www.dashfordevs.com"])("%s itself never reloads in a loop", async (host) => {
    const { d, replace } = client({ body: {}, headers: LOCKED }, host);
    await d.getGlobalData();
    expect(replace).not.toHaveBeenCalled();
  });

  it("on a server nothing is redirected and the data comes back", async () => {
    const { d } = client({ body: { global: { a: 1 } }, headers: LOCKED }, null);
    expect(await d.getGlobalData()).toEqual({ global: { a: 1 } });
  });

  it("not locked: nobody is moved", async () => {
    const { d, replace } = client({ body: { status: "ok", organization: { is_locked: false } } });
    await d.ping();
    await d.checkHealth();
    expect(replace).not.toHaveBeenCalled();
  });
});
