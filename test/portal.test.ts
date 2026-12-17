/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tests for dash.portal: every call goes to papi's portal paths with the site's key and the client's token,
 * paths carry ids only, and booking and ordering send an idempotency key.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { PAPI, loadV2, recorder, withGlobalFetch } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

describe("dash.portal", () => {
  it("calls the portal paths with the key and the client's token, ids only in the path", async () => {
    const { calls, fetchMock } = recorder(() => ({ body: { ok: true } }));
    await withGlobalFetch(fetchMock, async () => {
      const d = new V2.DashClient({ apiKey: "pk_live_clinic" });
      d.auth._accessToken = "dfdca_client";
      await d.portal.home();
      await d.portal.services();
      await d.portal.availability("svc__facial", "2027-01-11");
      await d.portal.appointments("past");
      await d.portal.book({ service_id: "svc__facial", start: "2027-01-11T10:00:00+00:00" });
      await d.portal.reschedule("evt__visit1", "2027-01-12T10:00:00+00:00");
      await d.portal.cancel("evt__visit1");
      await d.portal.documents();
      await d.portal.openDocument({ kind: "intake", id: "form__intake", appointment_id: "evt__visit1" });
      await d.portal.wallet();
      await d.portal.cards();
      await d.portal.receipts();
      await d.portal.receipt("ord__1");
      await d.portal.quoteOrder([{ size_id: "prodsize__a", quantity: 1 }]);
      await d.portal.placeOrder([{ size_id: "prodsize__a" }], { idempotency_key: "k1" });
    });
    const portal = calls.filter((c: any) => c.url.includes("/portal"));
    expect(portal.map((c: any) => `${c.method} ${c.url.replace(PAPI, "")}`)).toEqual([
      "GET /api/storefront/portal",
      "GET /api/storefront/portal/services",
      "GET /api/storefront/portal/availability?service=svc__facial&date=2027-01-11",
      "GET /api/storefront/portal/appointments?when=past",
      "POST /api/storefront/portal/appointments",
      "POST /api/storefront/portal/appointments/evt__visit1/reschedule",
      "POST /api/storefront/portal/appointments/evt__visit1/cancel",
      "GET /api/storefront/portal/documents",
      "POST /api/storefront/portal/documents/open",
      "GET /api/storefront/portal/wallet",
      "GET /api/storefront/portal/cards",
      "GET /api/storefront/portal/receipts",
      "GET /api/storefront/portal/receipts/ord__1",
      "POST /api/storefront/portal/orders/quote",
      "POST /api/storefront/portal/orders",
    ]);
    for (const call of portal) {
      expect(call.headers["x-api-key"]).toBe("pk_live_clinic");
      expect(call.headers.authorization).toBe("Bearer dfdca_client");
    }
    expect(portal[4].body.idempotency_key).toBeTruthy();
    expect(portal[14].body).toEqual({ items: [{ size_id: "prodsize__a" }], idempotency_key: "k1" });
  });

  it("needs a signed-in client", async () => {
    const d = new V2.DashClient({ apiKey: "pk_live_clinic" });
    expect(() => d.portal.wallet()).toThrow("Not authenticated");
  });
});
