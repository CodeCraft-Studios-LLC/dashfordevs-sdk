/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The payment module: processor-agnostic payments that load only the active processor's library,
 * tokenize card data, mount Stripe Elements in the site's own checkout, and call charge, authorize,
 * capture and void on the server.
 */

/**
 * Payment Module
 *
 * Processor-agnostic payments. In the browser, load() fetches the active
 * processor and its PUBLIC client config and loads only that processor's
 * library (Accept.js for Authorize.net, Stripe.js for Stripe); tokenize() turns card data into an
 * opaque token. Stripe (2026-11-25): mountCard() puts Stripe Elements in the site's own
 * checkout (never a Stripe-hosted page) and tokenize() returns a PaymentMethod id. charge/authorize/capture/void go through the storefront API,
 * which holds the processor credentials.
 *
 * v2: charge() and authorize() mask `line_items` (names -> "Item N",
 * descriptions dropped, non-opaque ids replaced) and keep `description` only
 * when it is just an order/invoice reference, because the API forwards both
 * to Authorize.net. Amounts, quantities, billing and invoice number are
 * unchanged.
 *
 * Dash Pay (2026-12-14, slug "dash-pay"): Stripe Connect on the store's own connected account. mountCard() works
 * as for Stripe (with Link on); mountPaymentElement() and mountExpressCheckout() add the Payment Element and the
 * Apple Pay / Google Pay / Link buttons. Every path ends in a PaymentMethod id that charge() takes as before.
 *
 * Tyche Pay (2026-12-22, slug "tyche-pay"): mountCard() and tokenize(billing) exactly as for Stripe. It only charges:
 * authorize(), capture() and void() are refused by the API.
 */

import type { DashClient } from "../client.js";
import type {
  AuthorizeData,
  AuthorizeResult,
  CaptureData,
  CaptureResult,
  CardData,
  ChargeData,
  ChargeResult,
  GooglePayOptions,
  PaymentToken,
  StorefrontPaymentProcessor,
  VoidData,
  VoidResult,
} from "../types.js";
import { AuthorizeNetCSR } from "../processors/authorize-net.js";
import { QuickBooksCSR } from "../processors/quickbooks.js";
import { StripeCSR, type StripeBilling, type StripeCardState, type StripeCardTargets, type StripeFieldStyle } from "../processors/stripe.js";
import { TychePayCSR } from "../processors/tyche-pay.js";
import { GooglePayCSR } from "../processors/google-pay.js";
import {
  DashPayCSR,
  type DashPayExpressHandlers,
  type DashPayExpressMethods,
  type DashPayExpressOptions,
  type DashPayPaymentElementOptions,
  type DashPayPaymentElementState,
} from "../processors/dash-pay.js";
import { maskLineItems, maskPaymentDescription } from "../core/privacy.js";

type ProcessorInfo = StorefrontPaymentProcessor & Record<string, any>;

function paymentPayload(data: ChargeData | AuthorizeData): Record<string, any> {
  const d: any = data;
  const payload: Record<string, any> = {
    token: d.token,
    descriptor: d.descriptor || "",
    amount: String(d.amount),
    currency: d.currency || "USD",
    invoice_number: d.invoiceNumber || d.invoice_number || "",
    description: maskPaymentDescription(d.description || ""),
    billing: d.billing || {},
  };
  if (d.shipping) payload.shipping = d.shipping;
  if (d.customer) payload.customer = d.customer;
  if (d.line_items) payload.line_items = maskLineItems(d.line_items);
  return payload;
}

export class PaymentModule {
  client: DashClient;
  _processor: ProcessorInfo | null;
  _clientConfig: Record<string, any> | null;
  _handler: AuthorizeNetCSR | QuickBooksCSR | StripeCSR | DashPayCSR | null;
  _loading: Promise<StorefrontPaymentProcessor> | null;
  _loaded: boolean;

  constructor(client: DashClient) {
    this.client = client;
    this._processor = null;
    this._clientConfig = null;
    this._handler = null;
    this._loading = null;
    this._loaded = false;
  }

  /** Load the active processor's client library (call once in a client layout). */
  async load(): Promise<StorefrontPaymentProcessor> {
    if (this._loaded) return this._processor as StorefrontPaymentProcessor;
    if (this._loading) return this._loading;

    this._loading = (async () => {
      const url = `${this.client.baseURL}/api/storefront/payment/client-config`;
      const data: any = await this.client._fetch(url);

      this._processor = data.processor;
      this._clientConfig = data.client_config;

      if (!this._processor) {
        throw new Error("No active payment processor configured for this organization.");
      }

      if (typeof window !== "undefined") {
        this._handler = this._createHandler(this._processor.slug, {
          ...(this._clientConfig || {}),
          environment: this._processor.environment,
          ...(this._processor.slug === "dash-pay"
            ? {
                link: this.linkEnabled,
                apple_pay_enabled: this._processor.apple_pay_enabled ?? true,
                google_pay_enabled: this._processor.google_pay_enabled ?? true,
              }
            : {}),
        });
        await this._handler.load();
      }

      this._loaded = true;
      return this._processor as StorefrontPaymentProcessor;
    })();

    return this._loading;
  }

  /** Active processor info (cached after load()). */
  async getProcessor(): Promise<StorefrontPaymentProcessor | null> {
    if (this._processor) return this._processor;

    const url = `${this.client.baseURL}/api/storefront/payment/processor`;
    const data: any = await this.client._fetch(url);
    this._processor = data.processor;
    return data.processor;
  }

  /** Tokenize card data with the loaded processor (browser only). */
  async tokenize(cardData: CardData | StripeBilling = {} as StripeBilling): Promise<PaymentToken> {
    if (!this._loaded || !this._handler) {
      throw new Error("Payment processor not loaded. Call dash.payment.load() first.");
    }

    if (typeof window === "undefined") {
      throw new Error(
        "tokenize() can only be called in a browser environment (CSR). Use charge() on the server side (SSR)."
      );
    }

    if (this._handler instanceof StripeCSR) {
      // Stripe reads the card from the mounted Elements; cardData only carries billing details.
      return this._handler.tokenize(cardData as StripeBilling) as Promise<PaymentToken>;
    }
    return (this._handler as AuthorizeNetCSR | QuickBooksCSR).tokenize(cardData as CardData) as Promise<PaymentToken>;
  }

  /** Stripe, Tyche Pay and Dash Pay: true when the card is collected by mountCard() (or the Payment Element), not raw inputs. */
  get usesCardElements(): boolean {
    return ["stripe", "tyche-pay", "dash-pay"].includes(this._processor?.slug ?? "");
  }

  /** The store takes payments with Dash Pay. */
  get isDashPay(): boolean {
    return this._processor?.slug === "dash-pay";
  }

  /** Dash Pay with its express buttons switched on: mountExpressCheckout() is available. */
  get supportsExpressCheckout(): boolean {
    return this.isDashPay && !!this._processor?.express_checkout;
  }

  /** Stripe Link is offered (Dash Pay only; a store's own Stripe keys never show it). */
  get linkEnabled(): boolean {
    return this.isDashPay && this._processor?.link !== false;
  }

  /** Which express buttons this browser can show, once mountExpressCheckout() is ready; null before, or when none. */
  get expressCheckoutMethods(): DashPayExpressMethods | null {
    return this._handler instanceof DashPayCSR ? this._handler.expressMethods : null;
  }

  /**
   * Stripe and Tyche Pay: mount the card number, expiry and CVC fields (Stripe Elements) into
   * the site's own containers, styled by `options.style`. Returns unmount().
   * Call after load(). Authorize.net sites keep their own inputs + tokenize(cardData).
   */
  mountCard(targets: StripeCardTargets, options: StripeFieldStyle = {}, onChange?: (state: StripeCardState) => void): () => void {
    if (!this._loaded || !this._handler) throw new Error("Call dash.payment.load() first.");
    if (!(this._handler instanceof StripeCSR)) {
      throw new Error(`mountCard() is for Stripe and Tyche Pay; this store uses ${this._processor?.slug}. Use tokenize(cardData).`);
    }
    return this._handler.mount(targets, options, onChange);
  }

  /**
   * Dash Pay: mount one Payment Element (card and Link) into the site's container. `options.amount` is the order
   * total in dollars, as for charge(). tokenize(billing) then returns its PaymentMethod. Returns unmount().
   */
  mountPaymentElement(
    target: HTMLElement | string,
    options: DashPayPaymentElementOptions,
    onChange?: (state: DashPayPaymentElementState) => void
  ): () => void {
    return this._dashPay("mountPaymentElement").mountPaymentElement(target, options, onChange);
  }

  /**
   * Dash Pay: mount the Apple Pay / Google Pay / Link buttons. When the customer approves, handlers.onToken gets
   * { token, descriptor, billing, expressPaymentType }: charge it there and throw if the charge fails. Returns unmount().
   */
  mountExpressCheckout(target: HTMLElement | string, options: DashPayExpressOptions, handlers: DashPayExpressHandlers): () => void {
    const handler = this._dashPay("mountExpressCheckout");
    if (!this.supportsExpressCheckout) throw new Error("Express checkout is not switched on for this store.");
    return handler.mountExpressCheckout(target, options, handlers);
  }

  /** Dash Pay: the order total changed (dollars); the Payment Element and express buttons follow it. */
  updateAmount(amount: number | string): void {
    this._dashPay("updateAmount").updateAmount(amount);
  }

  _dashPay(method: string): DashPayCSR {
    if (!this._loaded || !this._handler) throw new Error("Call dash.payment.load() first.");
    if (!(this._handler instanceof DashPayCSR)) {
      throw new Error(`${method}() is for Dash Pay; this store uses ${this._processor?.slug}.`);
    }
    return this._handler;
  }

  /** Authorize and capture in one call. */
  async charge(chargeData: ChargeData): Promise<ChargeResult> {
    if (!chargeData || !chargeData.token || !chargeData.amount) {
      throw new Error("token and amount are required for charge().");
    }

    const url = `${this.client.baseURL}/api/storefront/payment/charge`;
    return this.client._fetch(url, {
      method: "POST",
      body: JSON.stringify(paymentPayload(chargeData)),
    });
  }

  /** Place a hold without capturing (two-step flow, step 1). */
  async authorize(authData: AuthorizeData): Promise<AuthorizeResult> {
    if (!authData || !authData.token || !authData.amount) {
      throw new Error("token and amount are required for authorize().");
    }

    const url = `${this.client.baseURL}/api/storefront/payment/authorize`;
    return this.client._fetch(url, {
      method: "POST",
      body: JSON.stringify(paymentPayload(authData)),
    });
  }

  /** Capture a held authorization (optionally less than authorized). */
  async capture(captureData: CaptureData): Promise<CaptureResult> {
    if (!captureData || !captureData.transactionId) {
      throw new Error("transactionId is required for capture().");
    }

    const url = `${this.client.baseURL}/api/storefront/payment/capture`;
    const body: Record<string, any> = { transaction_id: captureData.transactionId };
    if (captureData.amount !== undefined) body.amount = String(captureData.amount);

    return this.client._fetch(url, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  /** Release a held authorization. */
  async void(voidData: VoidData): Promise<VoidResult> {
    if (!voidData || !voidData.transactionId) {
      throw new Error("transactionId is required for void().");
    }

    const url = `${this.client.baseURL}/api/storefront/payment/void`;
    return this.client._fetch(url, {
      method: "POST",
      body: JSON.stringify({ transaction_id: voidData.transactionId }),
    });
  }

  /** The underlying processor handler (after load()). */
  getHandler(): AuthorizeNetCSR {
    if (!this._handler) {
      throw new Error("Payment processor not loaded. Call load() first.");
    }
    return this._handler as AuthorizeNetCSR;
  }

  get isLoaded(): boolean {
    return this._loaded;
  }

  get processorSlug(): string | null {
    return this._processor?.slug || null;
  }

  get googlePayEnabled(): boolean {
    return !!this._processor?.google_pay_enabled;
  }

  get applePayEnabled(): boolean {
    return !!this._processor?.apple_pay_enabled;
  }

  /** Invoice-based processor (e.g. QuickBooks): skip the card form. */
  get isInvoiceBased(): boolean {
    return this._processor?.payment_type === "invoice";
  }

  get isProcessorConnected(): boolean {
    return this._processor?.connected ?? true;
  }

  /** A Google Pay controller bound to the active processor (Authorize.net). Requires load(). */
  googlePay(options: GooglePayOptions = {}): GooglePayCSR {
    if (!this._loaded) {
      throw new Error("Call dash.payment.load() before dash.payment.googlePay().");
    }

    let gateway: string;
    let gatewayMerchantId: string | undefined;
    if (this._processor?.slug === "authorize-net") {
      gateway = "authorizenet";
      gatewayMerchantId = this._clientConfig?.api_login_id;
    } else if (this._processor?.slug === "dash-pay") {
      throw new Error("Dash Pay shows Google Pay through dash.payment.mountExpressCheckout().");
    } else {
      throw new Error(
        `Google Pay is not supported for processor "${this._processor?.slug}". ` +
          "Only Authorize.net is wired up for Google Pay."
      );
    }

    if (!gatewayMerchantId) {
      throw new Error(
        "Google Pay could not resolve a gatewayMerchantId (api_login_id) from " +
          "the processor config. Check the org's Authorize.net configuration."
      );
    }

    return new GooglePayCSR({
      gateway,
      gatewayMerchantId,
      environment: options.environment || this._processor?.environment,
      merchantName: options.merchantName,
      merchantId: options.merchantId || this._processor?.google_pay_merchant_id,
      currencyCode: options.currencyCode,
      countryCode: options.countryCode,
      cardNetworks: options.cardNetworks,
      authMethods: options.authMethods,
      emailRequired: options.emailRequired,
      shippingAddressRequired: options.shippingAddressRequired,
      shippingAddressParameters: options.shippingAddressParameters,
      billingAddressRequired: options.billingAddressRequired,
      phoneNumberRequired: options.phoneNumberRequired,
      onShippingAddressChange: options.onShippingAddressChange as any,
      debug: options.debug,
    });
  }

  _createHandler(slug: string, config: Record<string, any>): AuthorizeNetCSR | QuickBooksCSR | StripeCSR | DashPayCSR {
    switch (slug) {
      case "authorize-net":
        return new AuthorizeNetCSR(config as any);
      case "quickbooks":
        return new QuickBooksCSR(config);
      case "stripe":
        return new StripeCSR(config as any);
      case "tyche-pay":
        return new TychePayCSR(config as any);
      case "dash-pay":
        return new DashPayCSR(config as any);
      default:
        throw new Error(`Unsupported payment processor: ${slug}. Supported: authorize-net, stripe, tyche-pay, dash-pay, quickbooks.`);
    }
  }
}

export default PaymentModule;
