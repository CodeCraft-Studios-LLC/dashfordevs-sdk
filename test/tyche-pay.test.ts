/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tests for Tyche Pay through dash.payment: Stripe's card fields on Tyche's key and account, and a descriptor that
 * says which card it is without ever carrying the number.
 */

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentModule } from "../src/services/payment";
import { TychePayCSR } from "../src/processors/tyche-pay";

const card = { brand: "visa", last4: "4242", exp_month: 3, exp_year: 2031 };

function setup(clientConfig: Record<string, any>, paymentMethod: Record<string, any> = { id: "pm_T1", card }) {
  const created: any[] = [];
  const stripe = {
    elements: vi.fn(() => ({
      create: (type: string, opts: any) => {
        const field = { type, opts, mount: vi.fn(), destroy: vi.fn(), on: vi.fn() };
        created.push(field);
        return field;
      },
    })),
    createPaymentMethod: vi.fn(async (_args: any) => ({ paymentMethod })),
  };
  (window as any).Stripe = vi.fn(() => stripe);
  const fetches: any[] = [];
  const client: any = {
    baseURL: "https://papi.test",
    _fetch: vi.fn(async (url: string, init?: any) => {
      fetches.push({ url, body: init?.body ? JSON.parse(init.body) : null });
      if (url.endsWith("/client-config")) {
        return { processor: { slug: "tyche-pay", name: "Tyche Pay", environment: "live" }, client_config: clientConfig };
      }
      return { success: true };
    }),
  };
  return { payment: new PaymentModule(client), stripe, created, fetches };
}

describe("Tyche Pay", () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="n"></div><div id="e"></div><div id="c"></div>`;
  });

  it("mounts the card fields on Tyche's key and account, without Link", async () => {
    const t = setup({ publishable_key: "pk_live_x", stripe_account: "acct_1" });
    await t.payment.load();
    expect((window as any).Stripe).toHaveBeenCalledWith("pk_live_x", { stripeAccount: "acct_1" });
    expect(t.payment.usesCardElements).toBe(true);
    expect(t.payment.isDashPay).toBe(false);
    expect(t.payment.getHandler()).toBeInstanceOf(TychePayCSR);
    t.payment.mountCard({ number: "#n", expiry: "#e", cvc: "#c" });
    expect(t.created.map((f) => f.type)).toEqual(["cardNumber", "cardExpiry", "cardCvc"]);
    expect(t.created[0].opts.disableLink).toBe(true);
  });

  it("starts without an account when Tyche names none", async () => {
    const t = setup({ publishable_key: "pk_live_x" });
    await t.payment.load();
    expect((window as any).Stripe).toHaveBeenCalledWith("pk_live_x");
  });

  it("says which card it is in the descriptor, and charge() sends both on", async () => {
    const t = setup({ publishable_key: "pk_live_x" });
    await t.payment.load();
    t.payment.mountCard({ number: "#n", expiry: "#e", cvc: "#c" });
    const token = await t.payment.tokenize({ name: "Kai Test", zip: "96815" });
    expect(token).toEqual({ token: "pm_T1", descriptor: "tyche.payment_method:visa:4242:03/2031" });
    await t.payment.charge({ ...token, amount: 10 } as any);
    expect(t.fetches.at(-1).body).toMatchObject({ token: "pm_T1", descriptor: token.descriptor, amount: "10" });
  });

  it("still tokenizes when the card's details are missing", async () => {
    const t = setup({ publishable_key: "pk_live_x" }, { id: "pm_T2" });
    await t.payment.load();
    t.payment.mountCard({ number: "#n", expiry: "#e", cvc: "#c" });
    expect(await t.payment.tokenize({})).toEqual({ token: "pm_T2", descriptor: "tyche.payment_method" });
  });

  it("fails to load without a publishable key, so a checkout can say payments are not ready", async () => {
    const t = setup({});
    await expect(t.payment.load()).rejects.toThrow(/publishable key/);
  });
});
