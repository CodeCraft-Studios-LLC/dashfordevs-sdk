/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Tyche Pay Processor - Client-Side (CSR), added 2026-12-22.
 *
 * Tyche Pay is a high-risk card processor that runs on Stripe, so its card fields are Stripe's: the same
 * mountCard() and tokenize() as a Stripe store (StripeCSR), with Tyche's publishable key and, when Tyche names
 * one, the store's account. Stripe Link stays off.
 *
 * The descriptor also carries the card's brand, last four and expiry, because Tyche's API doesn't say which card
 * was charged and the shopper's saved cards have to show it. Never a card number or CVC.
 */

import { StripeCSR, type StripeBilling, type StripeConfig } from "./stripe.js";

export interface TychePayConfig extends StripeConfig {
  /** The account the card fields run on (`acct_...`), when Tyche names one. */
  stripe_account?: string;
}

const DESCRIPTOR = "tyche.payment_method";

export class TychePayCSR extends StripeCSR {
  _stripeAccount: string;

  constructor(config: TychePayConfig) {
    super(config);
    this._stripeAccount = config.stripe_account || "";
  }

  override _stripeOptions(): Record<string, any> | undefined {
    return this._stripeAccount ? { stripeAccount: this._stripeAccount } : undefined;
  }

  /** The mounted card -> a PaymentMethod id, with what may be shown of the card in the descriptor. */
  override async tokenize(billing: StripeBilling = {}): Promise<{ token: string; descriptor: string }> {
    const paymentMethod = await this._createPaymentMethod(billing);
    const { brand, last4, exp_month, exp_year } = paymentMethod.card || {};
    const known = brand && last4 && exp_month && exp_year;
    const shown = known ? `:${brand}:${last4}:${String(exp_month).padStart(2, "0")}/${exp_year}` : "";
    return { token: paymentMethod.id, descriptor: DESCRIPTOR + shown };
  }
}

export default TychePayCSR;
