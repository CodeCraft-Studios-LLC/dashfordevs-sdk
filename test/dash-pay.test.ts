/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tests for Dash Pay (Stripe Connect on the store's connected account): Stripe.js starts with the connected
 * account and Link on, the Payment Element and Express Checkout share one deferred Elements group, and every path
 * ends in a PaymentMethod id. A store on its own Stripe keys keeps disableLink and the one-argument Stripe().
 */

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashPayCSR, toCents } from "../src/processors/dash-pay";
import { PaymentModule } from "../src/services/payment";

function fakeElement(type: string, opts: any) {
  const handlers: Record<string, (e: any) => any> = {};
  return {
    type,
    opts,
    mount: vi.fn(),
    destroy: vi.fn(),
    on: (ev: string, fn: any) => (handlers[ev] = fn),
    fire: (ev: string, e?: any) => handlers[ev]?.(e),
  };
}

function fakeStripe() {
  const created: any[] = [];
  const groups: any[] = [];
  const stripe = {
    elements: vi.fn((options?: any) => {
      const group = {
        options,
        create: vi.fn((type: string, opts: any) => {
          const el = fakeElement(type, opts);
          created.push(el);
          return el;
        }),
        update: vi.fn(),
        submit: vi.fn(async () => ({})),
      };
      groups.push(group);
      return group;
    }),
    createPaymentMethod: vi.fn(async (_args: any) => ({ paymentMethod: { id: "pm_dash_1" } })),
  };
  const byType = (t: string) => created.filter((e) => e.type === t).at(-1);
  return { stripe, created, groups, byType };
}

function moduleWith(config: any) {
  const client: any = { baseURL: "https://papi.test", _fetch: vi.fn(async () => config) };
  return new PaymentModule(client);
}

const DASH_PAY_CONFIG = {
  processor: {
    slug: "dash-pay",
    name: "Dash Pay",
    environment: "test",
    link: true,
    express_checkout: true,
    google_pay_enabled: true,
    apple_pay_enabled: true,
  },
  client_config: { publishable_key: "pk_test_platform", stripe_account: "acct_store1" },
};

describe("Dash Pay", () => {
  let fake: ReturnType<typeof fakeStripe>;
  beforeEach(() => {
    fake = fakeStripe();
    (window as any).Stripe = vi.fn(() => fake.stripe);
    document.body.innerHTML = `<div id="n"></div><div id="e"></div><div id="c"></div><div id="pe"></div><div id="x"></div>`;
  });

  it("starts Stripe.js on the store's connected account and leaves Link on in the card fields", async () => {
    const pay = moduleWith(DASH_PAY_CONFIG);
    await pay.load();
    expect(pay._handler).toBeInstanceOf(DashPayCSR);
    expect((window as any).Stripe).toHaveBeenCalledWith("pk_test_platform", { stripeAccount: "acct_store1" });
    expect(pay.isDashPay).toBe(true);
    expect(pay.supportsExpressCheckout).toBe(true);
    expect(pay.linkEnabled).toBe(true);
    expect(pay.usesCardElements).toBe(true);

    pay.mountCard({ number: "#n", expiry: "#e", cvc: "#c" });
    const number = fake.byType("cardNumber");
    expect(number.opts).not.toHaveProperty("disableLink");
    expect(number.opts.showIcon).toBe(true);
    const token = await pay.tokenize({ name: "Kai Test", zip: "96815" });
    expect(token).toEqual({ token: "pm_dash_1", descriptor: "stripe.payment_method" });
  });

  it("a store on its own Stripe keys is unchanged: one-argument Stripe() and disableLink: true", async () => {
    const pay = moduleWith({
      processor: { slug: "stripe", name: "Stripe", environment: "test" },
      client_config: { publishable_key: "pk_test_own" },
    });
    await pay.load();
    expect(pay._handler).not.toBeInstanceOf(DashPayCSR);
    expect((window as any).Stripe).toHaveBeenCalledWith("pk_test_own");
    expect((window as any).Stripe.mock.calls[0]).toHaveLength(1);
    expect(pay.isDashPay).toBe(false);
    expect(pay.supportsExpressCheckout).toBe(false);
    expect(pay.linkEnabled).toBe(false);
    expect(pay.usesCardElements).toBe(true);
    pay.mountCard({ number: "#n", expiry: "#e", cvc: "#c" });
    expect(fake.byType("cardNumber").opts.disableLink).toBe(true);
    expect(() => pay.mountPaymentElement("#pe", { amount: 10 })).toThrow(/is for Dash Pay/);
    expect(() => pay.mountExpressCheckout("#x", { amount: 10 }, { onToken: () => {} })).toThrow(/is for Dash Pay/);
  });

  it("the Payment Element runs on a deferred Elements group and tokenize() returns its PaymentMethod", async () => {
    const pay = moduleWith(DASH_PAY_CONFIG);
    await pay.load();
    const states: any[] = [];
    pay.mountPaymentElement("#pe", { amount: "49.99", appearance: { theme: "flat" } }, (s) => states.push(s));
    expect(fake.stripe.elements).toHaveBeenCalledWith({
      mode: "payment",
      amount: 4999,
      currency: "usd",
      paymentMethodCreation: "manual",
      paymentMethodTypes: ["card", "link"],
      appearance: { theme: "flat" },
    });
    const pe = fake.byType("payment");
    expect(pe.mount).toHaveBeenCalledWith("#pe");
    pe.fire("change", { complete: true, empty: false, value: { type: "card" } });
    expect(states.at(-1)).toEqual({ complete: true, empty: false, type: "card" });

    const token = await pay.tokenize({ name: "Kai Test", email: "kai@example.com", zip: "96815" });
    expect(token).toEqual({ token: "pm_dash_1", descriptor: "stripe.payment_method" });
    const group = fake.groups[0];
    expect(group.submit).toHaveBeenCalledTimes(1);
    expect(fake.stripe.createPaymentMethod).toHaveBeenCalledWith({
      elements: group,
      params: { billing_details: { name: "Kai Test", email: "kai@example.com", address: { postal_code: "96815", country: "US" } } },
    });
  });

  it("express checkout: confirm hands the PaymentMethod to onToken; a failed onToken marks the wallet payment failed", async () => {
    const pay = moduleWith(DASH_PAY_CONFIG);
    await pay.load();
    const onToken = vi.fn(async () => {});
    const onReady = vi.fn();
    pay.mountExpressCheckout("#x", { amount: 25, buttonType: { applePay: "buy" } }, { onToken, onReady });
    const ece = fake.byType("expressCheckout");
    expect(ece.opts.buttonType).toEqual({ applePay: "buy" });
    expect(ece.opts.paymentMethods).toMatchObject({ applePay: "auto", googlePay: "auto", link: "auto", paypal: "never" });

    ece.fire("ready", { availablePaymentMethods: { applePay: true, googlePay: false, link: true } });
    expect(onReady).toHaveBeenCalledWith({ applePay: true, googlePay: false, link: true });
    expect(pay.expressCheckoutMethods).toEqual({ applePay: true, googlePay: false, link: true });

    const resolve = vi.fn();
    ece.fire("click", { resolve });
    expect(resolve).toHaveBeenCalledWith({ emailRequired: true, phoneNumberRequired: false, billingAddressRequired: true });

    const billing = { name: "Kai Test", email: "kai@example.com", address: { postal_code: "96815", country: "US" } };
    const paymentFailed = vi.fn();
    await ece.fire("confirm", { expressPaymentType: "apple_pay", billingDetails: billing, paymentFailed });
    const group = fake.groups[0];
    expect(group.submit).toHaveBeenCalled();
    expect(fake.stripe.createPaymentMethod).toHaveBeenCalledWith({ elements: group });
    expect(onToken).toHaveBeenCalledWith({
      token: "pm_dash_1",
      descriptor: "stripe.payment_method",
      expressPaymentType: "apple_pay",
      billing,
    });
    expect(paymentFailed).not.toHaveBeenCalled();

    const onError = vi.fn();
    pay.mountExpressCheckout("#x", { amount: 25 }, { onToken: async () => Promise.reject(new Error("declined")), onError });
    const failed = vi.fn();
    await fake.byType("expressCheckout").fire("confirm", { expressPaymentType: "google_pay", billingDetails: {}, paymentFailed: failed });
    expect(failed).toHaveBeenCalledWith({ reason: "fail" });
    expect(onError.mock.calls[0][0].message).toBe("declined");
  });

  it("the Payment Element and Express Checkout share one Elements group and follow updateAmount()", async () => {
    const pay = moduleWith(DASH_PAY_CONFIG);
    await pay.load();
    pay.mountExpressCheckout("#x", { amount: 10 }, { onToken: () => {} });
    pay.mountPaymentElement("#pe", { amount: 12.5 });
    expect(fake.stripe.elements).toHaveBeenCalledTimes(1);
    expect(fake.groups[0].update).toHaveBeenCalledWith({ amount: 1250, currency: "usd" });
    pay.updateAmount("19.95");
    expect(fake.groups[0].update).toHaveBeenLastCalledWith({ amount: 1995 });
  });

  it("express checkout stays off unless the store switched it on, and wallets the store turned off are never shown", async () => {
    const off = moduleWith({ ...DASH_PAY_CONFIG, processor: { ...DASH_PAY_CONFIG.processor, express_checkout: false } });
    await off.load();
    expect(off.supportsExpressCheckout).toBe(false);
    expect(() => off.mountExpressCheckout("#x", { amount: 10 }, { onToken: () => {} })).toThrow(/not switched on/);

    fake = fakeStripe();
    (window as any).Stripe = vi.fn(() => fake.stripe);
    const noApple = moduleWith({ ...DASH_PAY_CONFIG, processor: { ...DASH_PAY_CONFIG.processor, apple_pay_enabled: false } });
    await noApple.load();
    noApple.mountExpressCheckout("#x", { amount: 10 }, { onToken: () => {} });
    expect(fake.byType("expressCheckout").opts.paymentMethods.applePay).toBe("never");
  });

  it("refuses an unknown slug and names dash-pay among the supported ones", () => {
    const pay = moduleWith(DASH_PAY_CONFIG);
    expect(() => pay._createHandler("square", {})).toThrow("Supported: authorize-net, stripe, tyche-pay, dash-pay, quickbooks.");
  });

  it("amounts go to Stripe in cents", () => {
    expect(toCents(49.99)).toBe(4999);
    expect(toCents("1,250.10")).toBe(125010);
    expect(() => toCents("abc")).toThrow();
  });
});
