/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * "Pause payments" (organizations General > Storefront; papi from 2026-11-30): papi
 * refuses checkout with 423 `payments_paused` and its ping says `payments_paused`.
 * The SDK sends a shopper on a checkout page back to the home page, and reports
 * the pause in checkHealth().
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadV2, recorder } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

const PAUSED = { error: "payments_paused", code: "payments_paused", message: "This store is not taking orders right now. Please check back soon." };

/** A browser with only what the redirect touches. Set AFTER the client is built,
 *  so the constructor's own browser work (footer badge, start-up ping) stays out. */
function browserAt(pathname: string) {
  const replace = vi.fn();
  (globalThis as any).window = { location: { pathname, replace } };
  return replace;
}

afterEach(() => {
  delete (globalThis as any).window;
});

describe("checkout while payments are paused", () => {
  it("a refused checkout sends a shopper on the checkout page home, and still rejects", async () => {
    const { fetchMock } = recorder(() => ({ status: 423, body: PAUSED }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const replace = browserAt("/checkout");
    await expect(d.checkout.start({ cartId: "cart__1", email: "jane@example.com" })).rejects.toMatchObject({
      status: 423,
      code: "payments_paused",
    });
    expect(replace).toHaveBeenCalledWith("/");
  });

  it("only from a checkout page: elsewhere the caller's own handling shows the message", async () => {
    const { fetchMock } = recorder(() => ({ status: 423, body: PAUSED }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const replace = browserAt("/products/blue-dream");
    await expect(d.checkout.start({ cartId: "cart__1", email: "jane@example.com" })).rejects.toMatchObject({
      code: "payments_paused",
    });
    expect(replace).not.toHaveBeenCalled();
  });

  it("the start-up ping sends a shopper who lands on a checkout page home", async () => {
    const { fetchMock } = recorder(() => ({ body: { status: "ok", organization: { is_locked: false }, payments_paused: true } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const replace = browserAt("/shop/checkout/shipping");
    await d._checkLockStatus();
    expect(replace).toHaveBeenCalledWith("/");
  });

  it("not paused: nobody is moved", async () => {
    const { fetchMock } = recorder(() => ({ body: { status: "ok", organization: { is_locked: false }, payments_paused: false } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const replace = browserAt("/checkout");
    await d._checkLockStatus();
    expect(replace).not.toHaveBeenCalled();
  });

  it("a path that only contains the word is not a checkout page", async () => {
    const { fetchMock } = recorder(() => ({ body: { status: "ok", organization: { is_locked: false }, payments_paused: true } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const replace = browserAt("/blog/checkout-tips-for-new-shops");
    await d._checkLockStatus();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("paymentsPaused()", () => {
  it("says so, and the site stays up (checkHealth is unchanged from v1)", async () => {
    const { fetchMock } = recorder(() => ({ body: { status: "ok", organization: { is_locked: false }, payments_paused: true } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    expect(await d.paymentsPaused()).toBe(true);
    expect(await d.checkHealth()).toMatchObject({ ok: true, maintenance: false });
  });

  it("is false when papi does not say so (an older papi) or cannot be reached", async () => {
    const older = recorder(() => ({ body: { status: "ok", organization: { is_locked: false } } }));
    expect(await new V2.DashClient({ apiKey: "pk_test_x", fetch: older.fetchMock }).paymentsPaused()).toBe(false);
    const down = recorder(() => ({ status: 500, body: { error: "boom" } }));
    expect(await new V2.DashClient({ apiKey: "pk_test_x", fetch: down.fetchMock, retries: 0 }).paymentsPaused()).toBe(false);
  });
});
