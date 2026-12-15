/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Fixes found while writing the developer docs (2026-12-14): free booking
 * times, saved-card removal, the site's own Turnstile check, newsletter
 * sign-up, checkout progress and page-group writes with a secret key.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { PAPI, loadV2, recorder } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

// A calendar open Monday to Friday 09:00-12:00 (Saturday 10:00-11:00), in Chicago.
const SETTINGS = {
  settings: {
    allow_overlapping: false,
    timezone: "America/Chicago",
    business_hours: {
      monday: { enabled: true, open: "09:00", close: "12:00" },
      tuesday: { enabled: true, open: "09:00", close: "12:00" },
      wednesday: { enabled: true, open: "09:00", close: "12:00" },
      thursday: { enabled: true, open: "09:00", close: "12:00" },
      friday: { enabled: true, open: "09:00", close: "12:00" },
      saturday: { enabled: true, open: "10:00", close: "11:00" },
      sunday: { enabled: false, open: "09:00", close: "17:00" },
    },
  },
};

function calendarResponder(over: { booked?: any[]; daysOff?: any[]; settings?: any } = {}) {
  return (url: string) => {
    if (url.includes("/calendar/settings")) return { body: over.settings ?? SETTINGS };
    if (url.includes("/calendar/days-off")) return { body: { days_off: over.daysOff ?? [] } };
    if (url.includes("/calendar/availability")) return { body: { slots: over.booked ?? [], timezone: "America/Chicago" } };
    return { body: {} };
  };
}

// 2026-12-01 is a Tuesday. "now" is pinned to before the range so nothing is in the past.
const BEFORE = new Date("2026-11-01T00:00:00Z");

describe("calendar: free times (getAvailability answers the BOOKED ones)", () => {
  it("getAvailability still returns the booked slots, as every live site expects", async () => {
    const booked = [{ start: "2026-12-01T10:00:00", end: "2026-12-01T11:00:00", all_day: false }];
    const { fetchMock, calls } = recorder(calendarResponder({ booked }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const r = await d.calendar.getAvailability("2026-12");
    expect(r.slots).toEqual(booked);
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/calendar/availability?month=2026-12`);
    expect(await d.calendar.getBookedSlots("2026-12")).toEqual(r);
  });

  it("getFreeSlots: business hours minus bookings, in the calendar's own time", async () => {
    const booked = [{ start: "2026-12-01T10:00:00", end: "2026-12-01T11:00:00", all_day: false }];
    const { fetchMock } = recorder(calendarResponder({ booked }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const r = await d.calendar.getFreeSlots({ date: "2026-12-01", duration: 60, now: BEFORE });
    expect(r.timezone).toBe("America/Chicago");
    expect(r.slots).toEqual([
      { start: "2026-12-01T09:00:00", end: "2026-12-01T10:00:00" },
      { start: "2026-12-01T11:00:00", end: "2026-12-01T12:00:00" },
    ]);
  });

  it("a step shorter than the meeting, a closed day, a day off and an all-day booking", async () => {
    const booked = [
      { start: "2026-12-02T09:30:00", end: "2026-12-02T10:00:00", all_day: false },
      { start: "2026-12-03T00:00:00", end: null, all_day: true },
    ];
    const daysOff = [{ id: "d1", title: "Holiday", start_date: "2026-12-04", end_date: "2026-12-04", recurring_yearly: false }];
    const { fetchMock } = recorder(calendarResponder({ booked, daysOff }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const r = await d.calendar.getFreeSlots({ from: "2026-12-02", to: "2026-12-06", duration: 30, step: 30, now: BEFORE });
    const starts = r.slots.map((s: any) => s.start);
    // Wednesday: 09:30 is taken.
    expect(starts.filter((s: string) => s.startsWith("2026-12-02"))).toEqual([
      "2026-12-02T09:00:00", "2026-12-02T10:00:00", "2026-12-02T10:30:00", "2026-12-02T11:00:00", "2026-12-02T11:30:00",
    ]);
    // Thursday all-day booking, Friday day off, Sunday closed.
    expect(starts.some((s: string) => s.startsWith("2026-12-03"))).toBe(false);
    expect(starts.some((s: string) => s.startsWith("2026-12-04"))).toBe(false);
    expect(starts.some((s: string) => s.startsWith("2026-12-06"))).toBe(false);
    // Saturday 10:00-11:00.
    expect(starts.filter((s: string) => s.startsWith("2026-12-05"))).toEqual(["2026-12-05T10:00:00", "2026-12-05T10:30:00"]);
  });

  it("a yearly day off that wraps the new year, and a booking with no end", async () => {
    const daysOff = [{ id: "d1", title: "Holidays", start_date: "2020-12-31", end_date: "2021-01-01", recurring_yearly: true }];
    const booked = [{ start: "2026-12-30T09:00:00", end: null, all_day: false }];
    const { fetchMock, calls } = recorder(calendarResponder({ booked, daysOff }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const r = await d.calendar.getFreeSlots({ from: "2026-12-30", to: "2027-01-01", duration: 60, now: BEFORE });
    expect(r.slots.map((s: any) => s.start)).toEqual(["2026-12-30T10:00:00", "2026-12-30T11:00:00"]);
    // Both months were asked for their bookings.
    const months = calls.filter((c) => c.url.includes("/availability")).map((c) => c.url.split("month=")[1]);
    expect(months).toEqual(["2026-12", "2027-01"]);
  });

  it("allow_overlapping keeps booked times; times already past (plus notice) are dropped", async () => {
    const booked = [{ start: "2026-12-01T10:00:00", end: "2026-12-01T11:00:00", all_day: false }];
    const settings = { settings: { ...SETTINGS.settings, allow_overlapping: true } };
    const { fetchMock } = recorder(calendarResponder({ booked, settings }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    // 09:40 in Chicago (UTC-6) is 15:40 UTC; with 30 minutes' notice the first start is 10:10 -> 11:00.
    const now = new Date("2026-12-01T15:40:00Z");
    const r = await d.calendar.getFreeSlots({ date: "2026-12-01", duration: 60, minNotice: 30, now });
    expect(r.slots.map((s: any) => s.start)).toEqual(["2026-12-01T11:00:00"]);
    const all = await d.calendar.getFreeSlots({ date: "2026-12-01", duration: 60, now: BEFORE });
    expect(all.slots.map((s: any) => s.start)).toEqual(["2026-12-01T09:00:00", "2026-12-01T10:00:00", "2026-12-01T11:00:00"]);
  });

  it("no business hours set: Monday to Friday, 09:00-17:00", async () => {
    const { fetchMock } = recorder(calendarResponder({ settings: { settings: { allow_overlapping: false, business_hours: {} } } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const r = await d.calendar.getFreeSlots({ from: "2026-12-05", to: "2026-12-07", duration: 240, now: BEFORE });
    expect(r.slots).toEqual([
      { start: "2026-12-07T09:00:00", end: "2026-12-07T13:00:00" },
      { start: "2026-12-07T13:00:00", end: "2026-12-07T17:00:00" },
    ]);
  });

  it("refuses a bad range before asking the API", async () => {
    const { fetchMock, calls } = recorder(calendarResponder());
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await expect(d.calendar.getFreeSlots({})).rejects.toThrow(/month, date or from/);
    await expect(d.calendar.getFreeSlots({ month: "december" })).rejects.toThrow(/YYYY-MM/);
    await expect(d.calendar.getFreeSlots({ from: "2026-12-01", to: "2027-03-01" })).rejects.toThrow(/62 days/);
    await expect(d.calendar.getFreeSlots({ date: "2026-12-01", duration: 0 })).rejects.toThrow(/duration/);
    expect(calls).toHaveLength(0);
  });

  it("a whole month", async () => {
    const { fetchMock } = recorder(calendarResponder());
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const r = await d.calendar.getFreeSlots({ month: "2026-12", duration: 60, now: BEFORE });
    // 23 weekdays x 3 + 4 Saturdays x 1
    expect(r.slots).toHaveLength(23 * 3 + 4);
    expect(r.slots[0]).toEqual({ start: "2026-12-01T09:00:00", end: "2026-12-01T10:00:00" });
  });
});

describe("paymentMethods.remove", () => {
  it("sends DELETE, the only method papi's route takes (POST was a 405)", async () => {
    const { fetchMock, calls } = recorder(() => ({ body: { success: true, message: "Payment method removed" } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    d.auth.setToken("access_1");
    const r = await d.paymentMethods.remove(12);
    expect(r.success).toBe(true);
    expect(calls[0].method).toBe("DELETE");
    expect(calls[0].url).toBe(`${PAPI}/api/customer/payment-methods/12/delete/`);
    expect(calls[0].headers.authorization).toBe("Bearer access_1");
    await d.paymentMethods.remove("a/b");
    expect(calls[1].url).toBe(`${PAPI}/api/customer/payment-methods/a%2Fb/delete/`);
  });

  it("the customer's only card: a typed LastPaymentMethodError with the server's sentence (409)", async () => {
    const message = "Add another card before removing this one.";
    const { fetchMock } = recorder(() => ({
      status: 409,
      body: { error: "last_payment_method", code: "last_payment_method", message },
    }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    d.auth.setToken("access_1");
    const err = await d.paymentMethods.remove("ppro__only").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(V2.LastPaymentMethodError);
    expect(err).toBeInstanceOf(V2.DashApiError);
    expect(V2.isDashApiError(err)).toBe(true);
    expect(V2.isLastPaymentMethodError(err)).toBe(true);
    expect(V2.LAST_PAYMENT_METHOD).toBe("last_payment_method");
    expect([err.status, err.code, err.message, err.retryable]).toEqual([409, "last_payment_method", message, false]);
  });

  it("other refusals stay plain DashApiErrors (card_in_use)", async () => {
    const { fetchMock } = recorder(() => ({
      status: 409,
      body: { error: "card_in_use", message: "This card pays for a subscription. Move the subscription to another card first." },
    }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    d.auth.setToken("access_1");
    const err = await d.paymentMethods.remove("ppro__sub").catch((e: unknown) => e);
    expect(V2.isDashApiError(err)).toBe(true);
    expect(err).not.toBeInstanceOf(V2.LastPaymentMethodError);
    expect(V2.isLastPaymentMethodError(err)).toBe(false);
    expect(err.code).toBe("card_in_use");
  });
});

describe("newsletter sign-up", () => {
  it("POSTs customers/subscribe with production's field names, no Turnstile", async () => {
    const { fetchMock, calls } = recorder(() => ({ status: 201, body: { success: true, created: true } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const r = await d.newsletter.subscribe({
      email: "a@b.co", firstName: "Ada", source: "footer", sourceUrl: "https://shop.test/", agreedToPrivacy: true,
      consentText: "I agree", privacyDocument: "/privacy",
    });
    expect(r).toEqual({ success: true, created: true });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/customers/subscribe`);
    expect(calls[0].body).toEqual({
      email: "a@b.co", first_name: "Ada", source: "footer", source_url: "https://shop.test/", agreed_to_privacy: true,
      consent_text: "I agree", privacy_document: "/privacy",
    });
    await d.newsletter.subscribe({ email: "c@d.co" });
    expect(calls[1].body).toEqual({ email: "c@d.co" });
  });

  it("refuses an address that is plainly not one, locally", async () => {
    const { fetchMock, calls } = recorder();
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await expect(d.newsletter.subscribe({ email: "nope" })).rejects.toThrow(/email/);
    expect(calls).toHaveLength(0);
  });
});

describe("checkout progress", () => {
  it("saves the shipping step for abandoned-checkout follow-up", async () => {
    const { fetchMock, calls } = recorder(() => ({ body: { saved: true, customer_updated: ["first_name"] } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const shipping = { first_name: "Ada", last_name: "L", address: "1 Main St", city: "Austin", state: "TX", zip_code: "78701", country: "US" };
    const r = await d.checkout.saveProgress({ cartId: "cart_1", email: "a@b.co", shipping });
    expect(r).toEqual({ saved: true, customer_updated: ["first_name"] });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/checkout/progress`);
    expect(calls[0].body).toEqual({ cart_id: "cart_1", email: "a@b.co", shipping });
    await expect(d.checkout.saveProgress({ cartId: "", email: "a@b.co", shipping })).rejects.toThrow(/cartId/);
    expect(calls).toHaveLength(1);
  });
});

describe("page groups with a secret key (dash.admin)", () => {
  const SK = "sk_test_x";
  it("lists, creates, reads, updates and deletes groups and items", async () => {
    const { fetchMock, calls } = recorder(() => ({ body: { ok: true } }));
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    const A = `${PAPI}/api/storefront/admin/page-groups`;
    await d.admin.listPageGroups();
    await d.admin.createPageGroup({ name: "Locations", slug: "locations" });
    await d.admin.listPageItems("locations");
    await d.admin.createPageItem("locations", { title: "Miami", slug: "miami", custom_fields: { city: "Miami" } });
    await d.admin.getPageItem("locations", "miami");
    await d.admin.updatePageItem("locations", "miami", { custom_fields: { state: "FL" } });
    await d.admin.deletePageItem("locations", "miami");
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", A],
      ["POST", A],
      ["GET", `${A}/locations/items`],
      ["POST", `${A}/locations/items`],
      ["GET", `${A}/locations/items/miami`],
      ["PATCH", `${A}/locations/items/miami`],
      ["DELETE", `${A}/locations/items/miami`],
    ]);
    expect(calls[1].body).toEqual({ name: "Locations", slug: "locations" });
    expect(calls[5].body).toEqual({ custom_fields: { state: "FL" } });
    for (const c of calls) expect(c.headers["x-api-key"]).toBe(SK);
  });

  it("uploads a named image and gallery images as multipart, without a JSON content type", async () => {
    const { fetchMock, calls } = recorder(() => ({ status: 201, body: { image: { name: "hero", url: "https://cdn/x.webp" } } }));
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    const file = new Blob(["x"], { type: "image/png" });
    await d.admin.uploadPageItemImage("locations", "miami", { name: "hero", file, altText: "Skyline", label: "Hero" });
    const init = fetchMock.mock.calls[0][1];
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/admin/page-groups/locations/items/miami/images`);
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get("name")).toBe("hero");
    expect((init.body as FormData).get("alt_text")).toBe("Skyline");
    expect((init.body as FormData).get("label")).toBe("Hero");
    expect((init.body as FormData).get("image")).toBeInstanceOf(Blob);
    expect(calls[0].headers["content-type"]).toBeUndefined();
    expect(calls[0].headers["x-api-key"]).toBe(SK);

    await d.admin.addPageItemGallery("locations", "miami", [file, file], { altText: "Street" });
    const g = fetchMock.mock.calls[1][1].body as FormData;
    expect(g.getAll("images")).toHaveLength(2);
    expect(g.get("alt_text")).toBe("Street");

    await d.admin.deletePageItemImage("locations", "miami", "hero");
    expect([calls[2].method, calls[2].url]).toEqual(["DELETE", `${PAPI}/api/storefront/admin/page-groups/locations/items/miami/images?name=hero`]);
    await d.admin.listPageItemImages("locations", "miami");
    await d.admin.listPageItemGallery("locations", "miami");
    expect(calls[4].url).toBe(`${PAPI}/api/storefront/admin/page-groups/locations/items/miami/gallery`);
  });

  it("slugs are path-encoded", async () => {
    const { fetchMock, calls } = recorder(() => ({ body: {} }));
    const d = new V2.DashClient({ apiKey: SK, fetch: fetchMock });
    await d.admin.getPageItem("a b", "c/d");
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/admin/page-groups/a%20b/items/c%2Fd`);
  });
});

describe("Turnstile: the site's own widget, checked with the site's secret and the visitor's IP", () => {
  const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
  const contact = { name: "Ada", email: "a@b.co", content: "Hello there", metadata: { ip_address: "203.0.113.9" } };

  function cloudflare(success: boolean) {
    return (url: string) =>
      url === SITEVERIFY
        ? { body: success ? { success: true } : { success: false, "error-codes": ["invalid-input-response"] } }
        : { status: 201, body: { success: true, message: "ok", submission_id: "cf_1" } };
  }

  it("with turnstileSecret: verified at Cloudflare first, the token never reaches papi", async () => {
    const { fetchMock, calls } = recorder(cloudflare(true));
    const d = new V2.DashClient({ apiKey: "sk_test_x", fetch: fetchMock, turnstileSecret: "0x_site_secret" });
    const r = await d.contact.submit({ ...contact, turnstile_token: "tok_1" });
    expect(r.submission_id).toBe("cf_1");
    expect(calls[0].url).toBe(SITEVERIFY);
    expect(calls[0].method).toBe("POST");
    const sent = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(String(sent)).toBe("secret=0x_site_secret&response=tok_1&remoteip=203.0.113.9");
    expect(calls[0].headers["x-api-key"]).toBeUndefined();
    expect(calls[1].url).toBe(`${PAPI}/api/storefront/contact`);
    expect(calls[1].body).toEqual(contact);
  });

  it("a failed check throws papi's captcha_failed error and sends nothing to papi", async () => {
    const { fetchMock, calls } = recorder(cloudflare(false));
    const d = new V2.DashClient({ apiKey: "sk_test_x", fetch: fetchMock, turnstileSecret: "0x_site_secret" });
    const err: any = await d.contact.submit({ ...contact, turnstile_token: "bad" }).catch((e: any) => e);
    expect(err).toBeInstanceOf(V2.DashApiError);
    expect([err.status, err.code, err.message]).toEqual([400, "captcha_failed", "Captcha verification failed"]);
    expect(err.details.details).toEqual(["invalid-input-response"]);
    expect(calls).toHaveLength(1);
  });

  it("a missing token is a failed check when a secret is set (a bot just leaves it out)", async () => {
    const { fetchMock, calls } = recorder(cloudflare(true));
    const d = new V2.DashClient({ apiKey: "sk_test_x", fetch: fetchMock, turnstileSecret: "0x_site_secret" });
    const err: any = await d.contact.submit(contact).catch((e: any) => e);
    expect([err.status, err.code]).toEqual([400, "captcha_failed"]);
    expect(calls).toHaveLength(0);
    // ...unless the site checked Turnstile itself.
    await d.contact.submit(contact, { turnstile: false });
    expect(calls.map((c) => c.url)).toEqual([`${PAPI}/api/storefront/contact`]);
  });

  it("without a secret nothing changes: the token is passed on as before", async () => {
    const { fetchMock, calls } = recorder(cloudflare(true));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await d.contact.submit({ ...contact, turnstile_token: "tok_1" });
    expect(calls).toHaveLength(1);
    expect(calls[0].body.turnstile_token).toBe("tok_1");
  });

  it("verifyTurnstile is exported for a site's own route", async () => {
    const S = await import("../dist/security/index.js");
    const { fetchMock } = recorder(cloudflare(true));
    expect(await S.verifyTurnstile("tok", { secret: "s", ip: "198.51.100.1", fetch: fetchMock as any })).toEqual({ success: true, errors: [] });
    expect(String(fetchMock.mock.calls[0][1].body)).toBe("secret=s&response=tok&remoteip=198.51.100.1");
    expect(await S.verifyTurnstile("", { secret: "s", fetch: fetchMock as any })).toEqual({ success: false, errors: ["missing-input-response"] });
    expect(fetchMock.mock.calls).toHaveLength(1);
  });
});
