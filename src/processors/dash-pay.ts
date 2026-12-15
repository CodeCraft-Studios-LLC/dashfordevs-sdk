/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Dash Pay Processor - Client-Side (CSR), added 2026-12-14.
 *
 * Dash Pay runs on Stripe Connect: every payment is made on the store's own connected
 * account, so Stripe.js starts as Stripe(publishable_key, { stripeAccount }). It is the
 * Stripe card flow (StripeCSR) with three differences:
 *
 * - Link is on (the card number field offers saved Link cards).
 * - mountPaymentElement(): one Payment Element with card and Link built in.
 * - mountExpressCheckout(): Apple Pay, Google Pay and Link buttons.
 *
 * Both share one Elements group in deferred mode: no PaymentIntent exists in the browser.
 * The customer's details become a PaymentMethod (`pm_...`), which the site hands to
 * dash.payment.charge() exactly like a card token. Stripe only ever learns the amount,
 * never what was bought.
 */

import { StripeCSR, type StripeBilling, type StripeConfig } from "./stripe.js";

export interface DashPayConfig extends StripeConfig {
  /** The store's connected account (`acct_...`), from client-config. */
  stripe_account: string;
}

export interface DashPayElementsOptions {
  /** The order total in dollars, the same number you pass to charge() (e.g. 49.99 or "49.99"). */
  amount: number | string;
  /** Three-letter currency, default "usd". */
  currency?: string;
  /** Stripe Elements appearance ({ theme, variables, rules }). */
  appearance?: Record<string, any>;
  /** Web fonts for Elements, e.g. [{ cssSrc: "https://fonts.googleapis.com/css2?family=Space+Grotesk" }]. */
  fonts?: Record<string, any>[];
}

export interface DashPayPaymentElementOptions extends DashPayElementsOptions {
  /** Payment Element layout: "tabs" (default), "accordion" or a layout object. */
  layout?: string | Record<string, any>;
  /**
   * Which details the element asks for, e.g. { billingDetails: { address: "never" } } when your checkout already
   * has the address. Anything set to "never" must then be passed to tokenize(billing).
   */
  fields?: Record<string, any>;
  /** Wallet buttons inside the Payment Element, e.g. { applePay: "never", googlePay: "never" } when Express Checkout shows them. */
  wallets?: Record<string, any>;
}

export interface DashPayPaymentElementState {
  /** Every required detail is filled in and valid. */
  complete: boolean;
  /** Nothing is filled in yet. */
  empty: boolean;
  /** The chosen method: "card", "link", ... */
  type: string | null;
}

export type DashPayButtonType = "buy" | "check-out" | "pay" | "plain" | "order" | "book" | "donate" | "subscribe" | string;

export interface DashPayExpressOptions extends DashPayElementsOptions {
  /** Button label per wallet, e.g. { applePay: "buy", googlePay: "buy" }. */
  buttonType?: { applePay?: DashPayButtonType; googlePay?: DashPayButtonType };
  /** Button colour per wallet, e.g. { applePay: "black", googlePay: "white" }. */
  buttonTheme?: { applePay?: string; googlePay?: string };
  /** Button height in px, 40 to 55. */
  buttonHeight?: string;
  /** How many buttons sit in a row before they wrap, e.g. { maxColumns: 3, maxRows: 1, overflow: "auto" }. */
  layout?: Record<string, any>;
  /** Ask the wallet for the customer's email. Default true. */
  emailRequired?: boolean;
  /** Ask the wallet for a phone number. Default false. */
  phoneNumberRequired?: boolean;
  /** Ask the wallet for the billing address. Default true. */
  billingAddressRequired?: boolean;
}

/** Which buttons the customer's browser can show (from Stripe's ready event). */
export interface DashPayExpressMethods {
  applePay: boolean;
  googlePay: boolean;
  link: boolean;
}

/** The billing details a wallet hands back. */
export interface DashPayExpressBilling {
  name?: string;
  email?: string;
  phone?: string;
  address?: {
    line1?: string;
    line2?: string | null;
    city?: string;
    state?: string;
    postal_code?: string;
    country?: string;
  };
}

export interface DashPayExpressToken {
  /** The PaymentMethod id (`pm_...`); pass it to charge() as the token. */
  token: string;
  /** Always "stripe.payment_method". */
  descriptor: string;
  /** "apple_pay", "google_pay" or "link". */
  expressPaymentType: string;
  billing: DashPayExpressBilling;
  /** Present only when the wallet was asked for a shipping address. */
  shipping?: Record<string, any>;
}

export interface DashPayExpressHandlers {
  /**
   * The customer approved the payment in their wallet. Charge it (dash.payment.charge) here; throw if the
   * charge fails and the wallet shows the payment as failed.
   */
  onToken: (result: DashPayExpressToken) => Promise<void> | void;
  /** The buttons are drawn. `methods` is null when this browser has no wallet to offer. */
  onReady?: (methods: DashPayExpressMethods | null) => void;
  /** The customer closed the wallet without paying. */
  onCancel?: () => void;
  /** Anything that went wrong after the customer approved (card refused, onToken threw). */
  onError?: (error: Error) => void;
}

/** Dollars (number or "49.99") -> whole cents for Stripe. */
export function toCents(amount: number | string): number {
  const n = typeof amount === "string" ? Number(amount.replace(/[$,\s]/g, "")) : amount;
  if (!Number.isFinite(n) || n < 0) throw new Error(`Dash Pay needs the order total as a number of dollars; got "${amount}".`);
  return Math.round(n * 100);
}

function billingDetails(billing: StripeBilling): Record<string, any> {
  const address: Record<string, string> = {};
  if (billing.address) address.line1 = billing.address;
  if (billing.city) address.city = billing.city;
  if (billing.state) address.state = billing.state;
  if (billing.zip) address.postal_code = billing.zip;
  if (billing.country) address.country = billing.country;
  else if (Object.keys(address).length) address.country = "US";
  return {
    ...(billing.name ? { name: billing.name } : {}),
    ...(billing.email ? { email: billing.email } : {}),
    ...(billing.phone ? { phone: billing.phone } : {}),
    ...(Object.keys(address).length ? { address } : {}),
  };
}

export class DashPayCSR extends StripeCSR {
  _stripeAccount: string;
  _link: boolean;
  _applePay: boolean;
  _googlePay: boolean;
  /** One deferred-mode Elements group shared by the Payment Element and Express Checkout. */
  _deferred: any;
  _paymentElement: any;
  _express: any;
  _expressMethods: DashPayExpressMethods | null;

  constructor(config: DashPayConfig & { link?: boolean; apple_pay_enabled?: boolean; google_pay_enabled?: boolean }) {
    super(config);
    this._stripeAccount = config.stripe_account;
    this._link = config.link ?? true;
    this._applePay = config.apple_pay_enabled ?? true;
    this._googlePay = config.google_pay_enabled ?? true;
    this._deferred = null;
    this._paymentElement = null;
    this._express = null;
    this._expressMethods = null;
  }

  override _stripeOptions(): Record<string, any> {
    return { stripeAccount: this._stripeAccount };
  }

  override get linkEnabled(): boolean {
    return this._link;
  }

  override async load(): Promise<void> {
    if (!this._stripeAccount) throw new Error("The store's Dash Pay account is missing from the payment config.");
    return super.load();
  }

  /** Buttons the customer's browser can show, once mountExpressCheckout() is ready (null before, or when none). */
  get expressMethods(): DashPayExpressMethods | null {
    return this._expressMethods;
  }

  /** The shared Elements group, created on first use; a later mount with new amount/currency updates it. */
  _elementsFor(options: DashPayElementsOptions): any {
    if (!this._stripe) throw new Error("Call dash.payment.load() before mounting Dash Pay.");
    const amount = toCents(options.amount);
    const currency = (options.currency || "usd").toLowerCase();
    if (this._deferred) {
      this._deferred.update({ amount, currency, ...(options.appearance ? { appearance: options.appearance } : {}) });
      return this._deferred;
    }
    this._deferred = this._stripe.elements({
      mode: "payment",
      amount,
      currency,
      // The server confirms the PaymentMethod id, so the browser only creates it.
      paymentMethodCreation: "manual",
      // Card (Apple Pay and Google Pay are cards) and Link; nothing that leaves the page.
      paymentMethodTypes: this._link ? ["card", "link"] : ["card"],
      ...(options.appearance ? { appearance: options.appearance } : {}),
      ...(options.fonts ? { fonts: options.fonts } : {}),
    });
    return this._deferred;
  }

  /** New order total (dollars) for the Payment Element and Express Checkout. */
  updateAmount(amount: number | string): void {
    if (!this._deferred) throw new Error("Mount the Payment Element or Express Checkout before updateAmount().");
    this._deferred.update({ amount: toCents(amount) });
  }

  /** Mount one Payment Element (card + Link) into the site's container. Returns an unmount function. */
  mountPaymentElement(
    target: HTMLElement | string,
    options: DashPayPaymentElementOptions,
    onChange?: (state: DashPayPaymentElementState) => void
  ): () => void {
    this._destroy("_paymentElement");
    const elements = this._elementsFor(options);
    const element = elements.create("payment", {
      ...(options.layout ? { layout: options.layout } : {}),
      ...(options.fields ? { fields: options.fields } : {}),
      ...(options.wallets ? { wallets: options.wallets } : {}),
    });
    element.on("change", (e: any) => {
      onChange?.({ complete: !!e.complete, empty: !!e.empty, type: e.value?.type ?? null });
    });
    element.mount(target);
    this._paymentElement = element;
    return () => this._destroy("_paymentElement");
  }

  /**
   * Mount the Apple Pay / Google Pay / Link buttons. When the customer approves in the wallet, the payment becomes
   * a PaymentMethod and handlers.onToken receives it. Returns an unmount function.
   */
  mountExpressCheckout(target: HTMLElement | string, options: DashPayExpressOptions, handlers: DashPayExpressHandlers): () => void {
    if (!handlers?.onToken) throw new Error("mountExpressCheckout() needs handlers.onToken to charge the payment.");
    this._destroy("_express");
    const elements = this._elementsFor(options);
    this._expressMethods = null;
    const element = elements.create("expressCheckout", {
      ...(options.buttonType ? { buttonType: options.buttonType } : {}),
      ...(options.buttonTheme ? { buttonTheme: options.buttonTheme } : {}),
      ...(options.buttonHeight ? { buttonHeight: options.buttonHeight } : {}),
      ...(options.layout ? { layout: options.layout } : {}),
      // The store's switches decide Apple Pay, Google Pay and Link; wallets that redirect away are never shown.
      paymentMethods: {
        applePay: this._applePay ? "auto" : "never",
        googlePay: this._googlePay ? "auto" : "never",
        link: this._link ? "auto" : "never",
        paypal: "never",
        amazonPay: "never",
        klarna: "never",
      },
    });

    element.on("ready", (e: any) => {
      const m = e?.availablePaymentMethods;
      this._expressMethods = m ? { applePay: !!m.applePay, googlePay: !!m.googlePay, link: !!m.link } : null;
      handlers.onReady?.(this._expressMethods);
    });

    element.on("click", (e: any) => {
      // Only what the order needs from the wallet; never line items or product names.
      e.resolve({
        emailRequired: options.emailRequired ?? true,
        phoneNumberRequired: options.phoneNumberRequired ?? false,
        billingAddressRequired: options.billingAddressRequired ?? true,
      });
    });

    element.on("cancel", () => handlers.onCancel?.());

    element.on("confirm", async (e: any) => {
      try {
        const submitted = await elements.submit();
        if (submitted?.error) throw new Error(submitted.error.message || "The payment could not be completed.");
        const { paymentMethod, error } = await this._stripe.createPaymentMethod({ elements });
        if (error || !paymentMethod?.id) throw new Error(error?.message || "The payment could not be completed.");
        await handlers.onToken({
          token: paymentMethod.id,
          descriptor: "stripe.payment_method",
          expressPaymentType: e?.expressPaymentType ?? "",
          billing: e?.billingDetails ?? {},
          ...(e?.shippingAddress ? { shipping: e.shippingAddress } : {}),
        });
      } catch (err) {
        try {
          e?.paymentFailed?.({ reason: "fail" });
        } catch {
          /* the wallet sheet is already closed */
        }
        handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    });

    element.mount(target);
    this._express = element;
    return () => this._destroy("_express");
  }

  /**
   * The Payment Element (when mounted) or the card fields -> a PaymentMethod id, in the { token, descriptor }
   * shape charge() takes.
   */
  override async tokenize(billing: StripeBilling = {}): Promise<{ token: string; descriptor: string }> {
    if (!this._paymentElement) return super.tokenize(billing);
    const elements = this._deferred;
    const submitted = await elements.submit();
    if (submitted?.error) throw new Error(submitted.error.message || "Check your payment details and try again.");
    const details = billingDetails(billing);
    const { paymentMethod, error } = await this._stripe.createPaymentMethod({
      elements,
      ...(Object.keys(details).length ? { params: { billing_details: details } } : {}),
    });
    if (error || !paymentMethod?.id) throw new Error(error?.message || "Your payment details could not be read. Check them and try again.");
    return { token: paymentMethod.id, descriptor: "stripe.payment_method" };
  }

  /** Unmount everything Dash Pay mounted: card fields, Payment Element and Express Checkout. */
  unmountAll(): void {
    super.unmount();
    this._destroy("_paymentElement");
    this._destroy("_express");
  }

  _destroy(which: "_paymentElement" | "_express"): void {
    const el = this[which];
    if (el) {
      try {
        el.destroy();
      } catch {
        /* already gone */
      }
    }
    this[which] = null;
    if (which === "_express") this._expressMethods = null;
    if (!this._paymentElement && !this._express) {
      this._deferred = null;
    }
  }
}

export default DashPayCSR;
