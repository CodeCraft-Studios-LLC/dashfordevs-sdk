/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tests for dash.meetings and DashVideoVisit's first step: a guest joins only after giving a name and
 * agreeing to policies, the site's key goes on every call, and nothing is sent before agreement.
 */

// @vitest-environment jsdom
/**
 * dash.meetings (papi /api/storefront/meetings/<code>/guest, 2026-11-29) and <DashVideoVisit>'s first step: a
 * guest joins one of the organization's meetings on its own site, only after giving a name and agreeing to the
 * policies. The site's key goes on every call; nothing is sent before the agreement.
 */
import React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it } from "vitest";
import { PAPI, loadV2, recorder, withGlobalFetch } from "./helpers";
import { DashVideoVisit } from "../src/react/DashVideoVisit";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

// React 19: act() needs this flag in a test environment (as test/react.test.tsx).
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const CODE = "abc-defg-hij";
const TOKEN = "guest-token-0123456789abcdef";

describe("dash.meetings", () => {
  it("previews, joins with the agreement, asks for the roster and leaves, with the site's key", async () => {
    const { calls, fetchMock } = recorder(() => ({ body: { ok: true } }));
    await withGlobalFetch(fetchMock, async () => {
      const d = new V2.DashClient({ apiKey: "pk_live_clinic" });
      await d.meetings.preview(CODE, TOKEN);
      await d.meetings.join(CODE, TOKEN, {
        name: "  Pat Patient ",
        consent: { privacy: true, terms: true, site_policies: ["https://clinic.example/privacy", "http://clinic.example/x"] },
      });
      await d.meetings.roster(CODE, "seat_signed");
      await d.meetings.leave(CODE, "seat_signed");
    });
    const visit = calls.filter((c: any) => c.url.includes("/meetings/"));
    expect(visit.map((c: any) => `${c.method} ${c.url.replace(PAPI, "")}`)).toEqual([
      `POST /api/storefront/meetings/${CODE}/guest`,
      `POST /api/storefront/meetings/${CODE}/guest/join`,
      `POST /api/storefront/meetings/${CODE}/guest/roster`,
      `POST /api/storefront/meetings/${CODE}/guest/leave`,
    ]);
    for (const call of visit) expect(call.headers["x-api-key"]).toBe("pk_live_clinic");
    expect(visit[0].body).toEqual({ token: TOKEN });
    expect(visit[1].body).toEqual({
      token: TOKEN, name: "Pat Patient",
      consent: { privacy: true, terms: true, site_policies: ["https://clinic.example/privacy"] }, // https only
    });
    expect(visit[2].body).toEqual({ seat: "seat_signed" });
  });

  it("refuses before any request: a bad code, no agreement, no name", async () => {
    const d = new V2.DashClient({ apiKey: "pk_live_clinic" });
    await expect(d.meetings.preview("not a code", TOKEN)).rejects.toThrow("abc-defg-hij");
    await expect(d.meetings.join(CODE, TOKEN, { name: "Pat", consent: { privacy: true } })).rejects.toThrow("agree");
    await expect(d.meetings.join(CODE, TOKEN, { name: " ", consent: { privacy: true, terms: true } })).rejects.toThrow("name");
    await expect(d.meetings.preview(CODE, "")).rejects.toThrow("token");
  });
});

describe("<DashVideoVisit>", () => {
  it("asks for a name and the agreement before the Join button works", async () => {
    const client = {
      meetings: {
        preview: async () => ({
          title: "Follow-up visit", host_name: "Dr. Rivera", status: "scheduled",
          policies: { privacy: "https://legal.dashfordevs.com/privacy", terms: "https://legal.dashfordevs.com/terms" },
        }),
        join: async () => { throw new Error("not in this test"); },
        roster: async () => ({ people: {} }),
        leave: async () => ({ ok: true }),
      },
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<DashVideoVisit client={client as any} code={CODE} token={TOKEN} chime={{}}
        sitePolicies={[{ label: "the clinic's privacy policy", url: "https://clinic.example/privacy" }]} />);
    });
    expect(host.textContent).toContain("Follow-up visit");
    expect(host.textContent).toContain("Dr. Rivera");
    const links = [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["https://clinic.example/privacy", "https://legal.dashfordevs.com/privacy",
      "https://legal.dashfordevs.com/terms"]);
    const join = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Join the visit"))!;
    expect(join.disabled).toBe(true);

    const input = host.querySelector("input:not([type=checkbox])") as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "Pat Patient");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(join.disabled).toBe(true); // a name, but no agreement yet
    await act(async () => {
      (host.querySelector("input[type=checkbox]") as HTMLInputElement).click();
    });
    expect(join.disabled).toBe(false);
    await act(async () => root.unmount());
  });
});
