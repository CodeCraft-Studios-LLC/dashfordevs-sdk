/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tests for dash.realEstate: every call is one of papi's seventeen public real estate rows, with the site's key,
 * filters written the way the service reads them, and forms sent once with their body unchanged.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { DashClient } from "../src/index";
import type { AlertInput, Building, InquiryInput, Listing, RealEstateSearch } from "../src/index";
import { PAPI, recorder } from "./helpers";

const P = `${PAPI}/api/storefront/realestate`;
const visitor = { name: "Fennimore Quist", email: "fq@example.test" };

beforeAll(() => {
  process.env.DASH4DEVS_SILENT = "1";
});

function setup(responder?: Parameters<typeof recorder>[0]) {
  const { calls, fetchMock } = recorder(responder ?? (() => ({ body: { results: [], total: 0 } })));
  const dash = new DashClient({ apiKey: "pk_live_brokerage", fetch: fetchMock as any, retries: 0 });
  return { dash, calls, fetchMock, urls: () => calls.map((c) => `${c.method} ${c.url.replace(P, "")}`) };
}

describe("dash.realEstate reads", () => {
  it("calls exactly the public rows, with the site's key", async () => {
    const t = setup();
    const re = t.dash.realEstate;
    await re.buildings.list();
    await re.buildings.get("five-park");
    await re.buildings.home("five-park", "1802");
    await re.buildings.home("five-park", "1802", { offer: "rent" });
    await re.listings.list();
    await re.listings.get("five-park-1802");
    await re.neighborhoods.list({ page: 2 });
    await re.neighborhoods.get("edgewater");
    await re.land.list({ area: "little-haiti" });
    await re.land.get("little-haiti-corner");
    await re.agents.list();
    await re.agents.get("ana-ruiz");
    await re.brokerage();
    await re.search();
    expect(t.urls()).toEqual([
      "GET /buildings", "GET /buildings/five-park", "GET /buildings/five-park/listings/1802",
      "GET /buildings/five-park/listings/1802?offer=rent", "GET /listings", "GET /listings/five-park-1802",
      "GET /neighborhoods?page=2", "GET /neighborhoods/edgewater", "GET /land?area=little-haiti",
      "GET /land/little-haiti-corner", "GET /agents", "GET /agents/ana-ruiz", "GET /brokerage", "GET /search",
    ]);
    expect(new Set(t.calls.map((c) => c.headers["x-api-key"]))).toEqual(new Set(["pk_live_brokerage"]));
  });

  it("writes filters the way the service reads them: a studio is 0, lists use commas, nothing empty is sent", async () => {
    const t = setup();
    await t.dash.realEstate.search({
      view: "listings", area: ["edgewater", "brickell"], q: "bay view", beds_min: 0, baths_min: 2.5,
      listing_status: ["available", "on_hold"], property_type: [], price_min_cents: undefined, rentals: "allowed",
      bbox: { west: -80.21, south: 25.75, east: -80.12, north: 25.82 }, sort: "price_asc", page: 3, page_size: 12,
    });
    await t.dash.realEstate.search({ bbox: "-80.21,25.75,-80.12,25.82" });
    await t.dash.realEstate.buildings.list({ featured: false, status: ["move_in_ready", "sold_out"] });
    await t.dash.realEstate.listings.list({ featured: true, building: "five-park" });
    const sent = t.calls.map((c) => Object.fromEntries(new URL(c.url).searchParams));
    expect(sent[0]).toEqual({
      view: "listings", area: "edgewater,brickell", q: "bay view", beds_min: "0", baths_min: "2.5",
      listing_status: "available,on_hold", rentals: "allowed", bbox: "-80.21,25.75,-80.12,25.82", sort: "price_asc",
      page: "3", page_size: "12",
    });
    expect(sent[1]).toEqual({ bbox: "-80.21,25.75,-80.12,25.82" });
    expect(sent[2]).toEqual({ status: "move_in_ready,sold_out" });
    expect(sent[3]).toEqual({ featured: "true", building: "five-park" });
  });

  it("keeps a slug inside its own path", async () => {
    const t = setup();
    await t.dash.realEstate.buildings.home("a/b", "18?02#x");
    expect(t.calls[0].url).toBe(`${P}/buildings/a%2Fb/listings/18%3F02%23x`);
    // As a page would meet it: a slug from the address bar that tries to climb to another route.
    await expect(async () => t.dash.realEstate.listings.get("../deals")).rejects.toThrow();
    await expect(async () => t.dash.realEstate.listings.get("..")).rejects.toThrow();
    expect(t.calls).toHaveLength(1);
  });
});

describe("dash.realEstate forms", () => {
  const sentOk = () => ({ status: 201, body: { success: true, message: "Your request has been sent.", inquiry_id: "inqy__a" } });

  it("sends each form to its own row, unchanged", async () => {
    const t = setup(sentOk);
    const inquiry: InquiryInput = {
      ...visitor, message: "Is the den closed off?", listing: "five-park-1802", turnstile_token: "tok",
      consent: true, consent_text: "I agree to be contacted.", details: { budget_max_cents: 250000000, beds: 2 },
    };
    const tour = { ...visitor, building: "five-park", mode: "video" as const, preferred_times: ["2027-01-11T15:00:00-05:00"] };
    expect((await t.dash.realEstate.sendInquiry(inquiry)).inquiry_id).toBe("inqy__a");
    await t.dash.realEstate.requestTour(tour);
    await t.dash.realEstate.stopAlerts("token-from-the-email-link");
    expect(t.urls()).toEqual(["POST /inquiries", "POST /tours", "POST /alerts/unsubscribe"]);
    expect(t.calls.map((c) => c.body)).toEqual([inquiry, tour, { token: "token-from-the-email-link" }]);
  });

  it("saves a search from options or from the search's own answer, always as text", async () => {
    const t = setup(sentOk);
    const agreed = { ...visitor, consent: true as const, consent_text: "Email me new homes." };
    await t.dash.realEstate.createAlert({ ...agreed, title: "Bay homes", filters: { area: ["edgewater", "brickell"], beds_min: 2 } });
    await t.dash.realEstate.createAlert({ ...agreed, filters: { area: "edgewater", beds_min: "2" } });
    await t.dash.realEstate.createAlert({ ...agreed, listing: "five-park-1802" });
    expect(t.calls.map((c) => c.body)).toEqual([
      { ...agreed, title: "Bay homes", filters: { area: "edgewater,brickell", beds_min: "2" } },
      { ...agreed, filters: { area: "edgewater", beds_min: "2" } },
      { ...agreed, listing: "five-park-1802" },
    ]);
  });

  it("leaves the Turnstile token to DashForDevs even when the client has a secret of its own", async () => {
    const { calls, fetchMock } = recorder(sentOk);
    const dash = new DashClient({ apiKey: "pk_live_brokerage", fetch: fetchMock as any, turnstileSecret: "0xsecret" });
    await dash.realEstate.sendInquiry({ ...visitor, message: "Hi", turnstile_token: "tok" });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.turnstile_token).toBe("tok");
  });

  it("is sent once, and says what was wrong", async () => {
    const t = setup(() => ({ status: 503, body: { error: "lead_unavailable", message: "We could not send this." } }));
    await expect(t.dash.realEstate.sendInquiry({ ...visitor, message: "Hi" })).rejects.toMatchObject({
      name: "DashApiError", status: 503, code: "lead_unavailable" });
    expect(t.calls).toHaveLength(1);
  });
});

describe("dash.realEstate types", () => {
  it("say what may be missing", () => {
    // Compile-time: a price that is not confirmed is null, and a form with consent needs its words.
    const price = (home: Listing | Building): number | null => ("price_cents" in home ? home.price_cents : home.price_from_cents);
    const names = (found: RealEstateSearch) => found.results.map((r) => (r.type === "building" ? r.name : r.title));
    // @ts-expect-error an alert always needs the visitor's consent
    const alert: AlertInput = { ...visitor, listing: "five-park-1802" };
    // @ts-expect-error a question needs its message
    const inquiry: InquiryInput = { ...visitor, kind: "question" };
    expect([typeof price, typeof names, alert.listing, inquiry.kind]).toEqual(["function", "function", "five-park-1802", "question"]);
  });
});
