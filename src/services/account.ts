/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Customer-account modules: email provider proxy, referrals, saved payment
 * methods, discount store, loyalty, earn-points, subscriptions, calendar.
 * Each mirrors its v1 file.
 */

import type { DashClient } from "../client.js";
import { LAST_PAYMENT_METHOD, LastPaymentMethodError, isDashApiError } from "../core/errors.js";
import type {
  ChangeSubscriptionPlanOptions,
  CreateSubscriptionOptions,
  DiscountStoreListResponse,
  DiscountStoreRedeemResponse,
  EarnPointsCompleteResponse,
  EarnPointsListResponse,
  LoyaltySummaryResponse,
  SubscriptionListResponse,
  SubscriptionResponse,
} from "../types.js";
import {
  type BookedSlot,
  type FreeSlot,
  computeFreeSlots,
  datesBetween,
  isDate,
  isMonth,
  lastOfMonth,
  monthsOf,
  wallNow,
} from "./calendar-slots.js";
import { seg } from "../core/url-guard.js";

export type { BookedSlot, FreeSlot } from "./calendar-slots.js";

export interface FreeSlotsOptions {
  /** A whole month, "YYYY-MM". */
  month?: string;
  /** One day, "YYYY-MM-DD". */
  date?: string;
  /** A range of days, "YYYY-MM-DD" to "YYYY-MM-DD" inclusive (at most 62 days). */
  from?: string;
  to?: string;
  /** Minutes per booking. Default 60. */
  duration?: number;
  /** Minutes between one start and the next. Default: the duration. */
  step?: number;
  /** Minutes of notice: nothing starts sooner than this from now. Default 0. */
  minNotice?: number;
  /** "Now", for times already past. Default: the current time. */
  now?: Date;
}

export interface FreeSlotsResponse {
  /** The calendar's IANA time zone; every time in `slots` is wall-clock time there. */
  timezone: string;
  duration: number;
  slots: FreeSlot[];
}

function bearer(client: DashClient): { Authorization: string } {
  const token = client.auth._accessToken;
  if (!token) throw new Error("Not authenticated");
  return { Authorization: `Bearer ${token}` };
}

// =============================================================================
// Email (Klaviyo through the platform; provider keys stay server-side)
// =============================================================================

export class EmailModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  /** Identify/update a customer profile in the email provider. */
  async identify(options: {
    email: string;
    first_name?: string;
    last_name?: string;
    phone?: string;
    properties?: Record<string, any>;
  }): Promise<{ message: string }> {
    const { email, first_name, last_name, phone, properties } = options;

    if (!email) {
      throw new Error("email is required");
    }

    const url = `${this.client.baseURL}/api/storefront/email/identify`;
    return this.client._fetch(url, {
      method: "POST",
      body: JSON.stringify({ email, first_name, last_name, phone, properties }),
    });
  }

  /** Track an event in the email provider (can trigger flows). */
  async track(options: { email: string; event: string; properties?: Record<string, any> }): Promise<{ message: string }> {
    const { email, event, properties } = options;

    if (!email) {
      throw new Error("email is required");
    }
    if (!event) {
      throw new Error("event name is required");
    }

    const url = `${this.client.baseURL}/api/storefront/email/track`;
    return this.client._fetch(url, {
      method: "POST",
      body: JSON.stringify({ email, event, properties }),
    });
  }
}

// =============================================================================
// Referrals
// =============================================================================

export class ReferralsModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  /** Validate a referral secret and get/create a discount code. */
  async validate(data: { secret: string; subtotal: string | number; cart_id?: string }): Promise<{
    valid: boolean;
    referrer_first_name: string;
    code: string;
    is_percentage: boolean;
    rate: string;
    discount_amount: string;
    meetsMinimum: boolean;
    error?: string;
  }> {
    const url = `${this.client.baseURL}/api/storefront/referrals/validate`;
    return this.client._fetch(url, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }

  /** Referral dashboard for the signed-in customer. */
  async dashboard(): Promise<{
    referral_secret: string;
    referral_link: string;
    total_referrals: number;
    total_points_earned: number;
    points_balance: number;
    recent_referrals: any[];
  }> {
    const headers = bearer(this.client);
    const url = `${this.client.baseURL}/api/storefront/referrals/dashboard`;
    return this.client._fetch(url, { headers });
  }
}

// =============================================================================
// Saved payment methods (read / remove / set default; cards are saved by the
// processor's own tokenizer, never through this SDK)
// =============================================================================

export class PaymentMethodsModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  _auth(): { Authorization: string } {
    return bearer(this.client);
  }

  async list(): Promise<{
    payment_methods: {
      profile_id: number;
      card_type: string;
      last_four: string;
      expiry: string;
      is_default: boolean;
    }[];
  }> {
    const url = `${this.client.baseURL}/api/customer/payment-methods/`;
    return this.client._fetch(url, { headers: this._auth() });
  }

  /**
   * Forget a saved card. The server decides what blocks it: a subscription it pays
   * for (409 `card_in_use`), or being the customer's only card (409
   * `last_payment_method`, thrown as a LastPaymentMethodError whose message is
   * "Add another card before removing this one."). Removing the default card
   * makes another one the default. DELETE: v1 sent POST, which papi's route
   * refuses (405).
   */
  async remove(profileId: number | string): Promise<{ success?: boolean; message?: string }> {
    const url = `${this.client.baseURL}/api/customer/payment-methods/${encodeURIComponent(String(profileId))}/delete/`;
    try {
      return await this.client._fetch(url, { method: "DELETE", headers: this._auth() });
    } catch (err) {
      if (isDashApiError(err) && err.status === 409 && err.code === LAST_PAYMENT_METHOD) {
        throw new LastPaymentMethodError(err);
      }
      throw err;
    }
  }

  /** Make one card the default for future charges. */
  async setDefault(profileId: number | string): Promise<{ success?: boolean; message?: string }> {
    const url = `${this.client.baseURL}/api/customer/payment-methods/${encodeURIComponent(String(profileId))}/set-default/`;
    return this.client._fetch(url, { method: "POST", headers: this._auth() });
  }
}

// =============================================================================
// Discount store (spend loyalty points on one-time codes)
// =============================================================================

export class DiscountStoreModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  /** Available products (and the customer's balance when signed in). */
  async list(): Promise<DiscountStoreListResponse> {
    const url = `${this.client.baseURL}/api/storefront/discount-store`;
    return this.client._fetch(url);
  }

  /** Redeem a product with points (requires sign-in). */
  async redeem(productId: string): Promise<DiscountStoreRedeemResponse> {
    const headers = bearer(this.client);
    const url = `${this.client.baseURL}/api/storefront/discount-store/redeem`;
    return this.client._fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ product_id: productId }),
    });
  }
}

// =============================================================================
// Loyalty (print the server's `display` strings; do not rebuild them)
// =============================================================================

export class LoyaltyModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  /** The programme for this tenant, plus the caller's balance when signed in. */
  async summary(): Promise<LoyaltySummaryResponse> {
    const url = `${this.client.baseURL}/api/storefront/loyalty/summary`;
    return this.client._fetch(url);
  }
}

// =============================================================================
// Earn points (one-time social tasks)
// =============================================================================

export class EarnPointsModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  /** Completed tasks for the signed-in customer. */
  async list(): Promise<EarnPointsListResponse> {
    const headers = bearer(this.client);
    const url = `${this.client.baseURL}/api/storefront/earn-points/tasks`;
    return this.client._fetch(url, { headers });
  }

  /** Mark a task completed and award points (once per task). */
  async complete(taskId: string): Promise<EarnPointsCompleteResponse> {
    const headers = bearer(this.client);
    const url = `${this.client.baseURL}/api/storefront/earn-points/complete`;
    return this.client._fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ task_id: taskId }),
    });
  }
}

// =============================================================================
// Subscriptions (account flow: signed-in customer + saved card)
// =============================================================================

export class SubscriptionsModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  _authHeaders(): { Authorization: string } {
    return bearer(this.client);
  }

  _url(path = ""): string {
    return `${this.client.baseURL}/api/customer/subscriptions/${path}`;
  }

  /** Every subscription of the signed-in customer, newest first. */
  async list(): Promise<SubscriptionListResponse> {
    return this.client._fetch(this._url(), { headers: this._authHeaders() });
  }

  /** Start a subscription (planId from size.subscription_plans; saved card required). */
  async create(options: CreateSubscriptionOptions = {} as CreateSubscriptionOptions): Promise<SubscriptionResponse> {
    const { planId, paymentProfileId, quantity = 1, shippingAddress } = options;
    if (!planId || !paymentProfileId) {
      throw new Error("planId and paymentProfileId are required");
    }
    return this.client._fetch(this._url(), {
      method: "POST",
      headers: this._authHeaders(),
      body: JSON.stringify({
        plan_id: planId,
        payment_profile_id: paymentProfileId,
        quantity,
        shipping_address: shippingAddress || {},
      }),
    });
  }

  /** Cancel for good (terminal). */
  async cancel(subscriptionId: string): Promise<SubscriptionResponse> {
    return this.client._fetch(this._url(`${seg(subscriptionId)}/cancel/`), {
      method: "POST",
      headers: this._authHeaders(),
    });
  }

  /** Pause billing, keeping the billing day. */
  async pause(subscriptionId: string): Promise<SubscriptionResponse> {
    return this.client._fetch(this._url(`${seg(subscriptionId)}/pause/`), {
      method: "POST",
      headers: this._authHeaders(),
    });
  }

  /** Restart a paused subscription. */
  async resume(subscriptionId: string): Promise<SubscriptionResponse> {
    return this.client._fetch(this._url(`${seg(subscriptionId)}/resume/`), {
      method: "POST",
      headers: this._authHeaders(),
    });
  }

  /** Point future charges at a different saved card. */
  async updatePayment(subscriptionId: string, paymentProfileId: string): Promise<SubscriptionResponse> {
    if (!paymentProfileId) throw new Error("paymentProfileId is required");
    return this.client._fetch(this._url(`${seg(subscriptionId)}/update-payment/`), {
      method: "POST",
      headers: this._authHeaders(),
      body: JSON.stringify({ payment_profile_id: paymentProfileId }),
    });
  }

  /** Change size, frequency or quantity by moving to another plan. */
  async changePlan(
    subscriptionId: string,
    options: ChangeSubscriptionPlanOptions = {} as ChangeSubscriptionPlanOptions
  ): Promise<SubscriptionResponse> {
    const { planId, quantity, resetBillingDate = false } = options;
    if (!planId) throw new Error("planId is required");
    const body: Record<string, any> = { plan_id: planId, reset_billing_date: resetBillingDate };
    if (quantity !== undefined) body.quantity = quantity;
    return this.client._fetch(this._url(`${seg(subscriptionId)}/change-plan/`), {
      method: "POST",
      headers: this._authHeaders(),
      body: JSON.stringify(body),
    });
  }
}

// =============================================================================
// Calendar
// =============================================================================

export class CalendarModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  /** Business hours and overlap policy. */
  async getSettings(): Promise<{ settings: { allow_overlapping: boolean; business_hours: Record<string, any>; timezone?: string } }> {
    return this.client._fetch(`${this.client.baseURL}/api/storefront/calendar/settings`);
  }

  /** Days off. */
  async getDaysOff(): Promise<{
    days_off: Array<{ id: string; title: string; start_date: string; end_date: string; recurring_yearly: boolean }>;
  }> {
    return this.client._fetch(`${this.client.baseURL}/api/storefront/calendar/days-off`);
  }

  /**
   * The times already BOOKED in a month (YYYY-MM), despite the name, plus the
   * calendar's time zone. The name and answer are the API's
   * (`calendar/availability`) and sites subtract these from their hours, so
   * they stay. For the times a customer can book, use `getFreeSlots()`.
   */
  async getAvailability(month: string): Promise<{ slots: Array<{ start: string; end: string | null; all_day: boolean }>; timezone?: string }> {
    return this.client._fetch(
      `${this.client.baseURL}/api/storefront/calendar/availability?month=${encodeURIComponent(month)}`
    );
  }

  /** The times already booked in a month (YYYY-MM). Same call as `getAvailability()`, named for what it answers. */
  async getBookedSlots(month: string): Promise<{ slots: Array<{ start: string; end: string | null; all_day: boolean }>; timezone?: string }> {
    return this.getAvailability(month);
  }

  /**
   * The times a customer can book: business hours, minus days off, minus
   * what is already booked (unless the calendar allows overlapping), minus
   * what has already started. Times are the calendar's wall-clock time, the
   * form `book()` takes:
   *
   *   const { slots } = await dash.calendar.getFreeSlots({ date: "2026-12-01", duration: 30, step: 30 });
   *   await dash.calendar.book({ start: slots[0].start, end: slots[0].end, customer_name, customer_email });
   *
   * With no business hours set, Monday to Friday 09:00-17:00 is assumed.
   * Someone else can still book the same time first: `book()` answers 409 then.
   */
  async getFreeSlots(options: FreeSlotsOptions = {}): Promise<FreeSlotsResponse> {
    const duration = options.duration ?? 60;
    const step = options.step ?? duration;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 24 * 60) {
      throw new Error("getFreeSlots: duration must be between 1 and 1440 minutes");
    }
    if (!Number.isFinite(step) || step <= 0) throw new Error("getFreeSlots: step must be a positive number of minutes");

    let from: string;
    let to: string;
    if (options.month !== undefined) {
      if (!isMonth(options.month)) throw new Error("getFreeSlots: month must be YYYY-MM");
      from = `${options.month}-01`;
      to = lastOfMonth(options.month);
    } else if (options.date !== undefined) {
      if (!isDate(options.date)) throw new Error("getFreeSlots: date must be YYYY-MM-DD");
      from = to = options.date;
    } else if (options.from !== undefined) {
      from = options.from;
      to = options.to ?? options.from;
      if (!isDate(from) || !isDate(to) || to < from) throw new Error("getFreeSlots: from and to must be YYYY-MM-DD, from first");
    } else {
      throw new Error("getFreeSlots: pass a month, date or from/to");
    }
    const dates = datesBetween(from, to);
    if (dates.length > 62) throw new Error("getFreeSlots: at most 62 days at a time");

    const [settingsRes, daysOffRes, ...booked] = await Promise.all([
      this.getSettings(),
      this.getDaysOff(),
      ...monthsOf(dates).map((m) => this.getAvailability(m)),
    ]);
    const settings: Record<string, any> = (settingsRes && settingsRes.settings) || {};
    const timezone = booked.find((b) => b && b.timezone)?.timezone || settings.timezone || "UTC";
    const slots: BookedSlot[] = booked.flatMap((b) => (b && Array.isArray(b.slots) ? b.slots : []));
    const earliest = wallNow(options.now ?? new Date(), timezone) + Math.max(0, options.minNotice ?? 0) * 60_000;

    return {
      timezone,
      duration,
      slots: computeFreeSlots({
        dates,
        businessHours: settings.business_hours,
        daysOff: (daysOffRes && daysOffRes.days_off) || [],
        booked: slots,
        allowOverlapping: !!settings.allow_overlapping,
        duration,
        step,
        earliest,
      }),
    };
  }

  /** Create a booking. The customer's details travel in the POST body only. */
  async book(data: {
    start: string;
    end?: string;
    customer_name: string;
    customer_email: string;
    customer_phone?: string;
    trip_type?: string;
    guests?: number;
    notes?: string;
    all_day?: boolean;
    metadata?: Record<string, any>;
  }): Promise<{ success: boolean; message: string; booking: { id: string; start: string; end: string } }> {
    return this.client._fetch(`${this.client.baseURL}/api/storefront/calendar/book`, {
      method: "POST",
      body: JSON.stringify(data),
    });
  }
}
