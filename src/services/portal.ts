/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The dash.portal module: a med spa's client portal on the practice's own site - book a treatment with a
 * deposit, see and change visits, open forms and documents to sign, see the wallet and receipts, buy products.
 */

/**
 * The client portal (papi /api/storefront/portal/..., med spa module 14, 2026-12-16).
 *
 * The client signs in with `dash.auth` first; every call sends their token and the site's key. The practice
 * switches the portal on in its dashboard (Calendar > Client Portal); until then every call answers 403
 * `portal_unavailable`.
 *
 *   const home = await dash.portal.home();                       // greeting, policy, counts
 *   const { services } = await dash.portal.services();          // the treatment menu
 *   const { slots } = await dash.portal.availability(serviceId, "2027-01-11");
 *   const { appointment } = await dash.portal.book({ service_id: serviceId, start: slots[0] });
 *   await dash.portal.reschedule(appointment.id, otherStart);
 *   await dash.portal.cancel(appointment.id);                    // gives the deposit back
 *   const { documents } = await dash.portal.documents();
 *   const { url } = await dash.portal.openDocument(documents[0]); // a fresh signing or form link
 *   const { wallet } = await dash.portal.wallet();
 *   const quote = await dash.portal.quoteOrder([{ size_id, quantity: 1 }]);
 *   if (quote.needs_provider_approval) show(quote.notice);      // say so plainly before they order
 *   const { order } = await dash.portal.placeOrder([{ size_id, quantity: 1 }]);
 *   const { receipts } = await dash.portal.receipts();
 *
 * Deposits and product orders are charged to a card the client already has on file (`dash.portal.cards()`):
 * the portal shows no card form and loads no payment script. Paths carry ids only. For a practice with HIPAA
 * on, every answer is written to its audit trail before it is sent, sessions end after 15 idle minutes and 12
 * hours at most, and receipts name no item. Keep portal pages `noindex` and free of third-party scripts.
 */

import type { DashClient } from "../client.js";
import { seg } from "../core/url-guard.js";

export interface PortalHome {
  client: { id: string; first_name: string };
  policy: { cancel_hours: number; reschedule_hours: number };
  counts: { upcoming: number; documents: number };
  hipaa: boolean;
}

export interface PortalService {
  id: string;
  name: string;
  category: string | null;
  price: string;
  deposit: string;
  duration_minutes: number;
  /** Care instructions, sanitized HTML from the practice. */
  pre_care: string;
  post_care: string;
  /** How many forms the treatment needs before the visit. */
  forms: number;
}

export interface PortalVisit {
  id: string;
  start: string;
  end: string;
  status: "booked" | "confirmed" | "arrived" | "in_treatment" | "done" | "no_show" | "cancelled";
  service_id: string | null;
  service: string | null;
  price: string;
  deposit: string;
  can_cancel: boolean;
  can_reschedule: boolean;
  /** The last moment it can be cancelled or moved online. */
  cancel_by: string;
  reschedule_by: string;
  pre_care: string;
  post_care: string;
  deposit_paid?: { amount: string; card_last4: string; card_brand: string };
  deposit_returned?: boolean;
}

export interface PortalDocument {
  kind: "document" | "form" | "intake";
  id: string;
  title: string;
  status: string;
  your_turn: boolean;
  expires_at: string | null;
  /** intake only: the visit that needs it, and when. */
  appointment_id?: string;
  before?: string;
}

export interface PortalCredit {
  label: string;
  kind: "quantity" | "amount" | string;
  left: number | string;
  total: number | string;
  expires_at: string | null;
  usable: boolean;
}

export interface PortalWallet {
  account_credit: string;
  gift_card_balance: string;
  gift_cards: { id: string; last4: string; balance: string; status: string; expires_at: string | null }[];
  packages: {
    id: string; name: string; status: string; sessions_left: number; sessions_total: number;
    expires_at: string | null; credits: PortalCredit[];
  }[];
  memberships: {
    id: string; name: string; status: string; next_billing_on: string | null; period_end: string | null;
    credits: PortalCredit[];
  }[];
  member_discounts: { retail_percent: string; service_percent: string };
  as_of: string;
}

export interface PortalCard {
  profile_ref: string;
  brand: string;
  last4: string;
  exp: string;
  is_default: boolean;
}

export interface PortalReceipt {
  id: string;
  number: string;
  date: string;
  status: string;
  payment_status: string;
  total: string;
  paid: string;
  refunded: boolean;
  waiting_for_approval: boolean;
  /** receipt() only. A practice with HIPAA on names no item: one line, "Your visit" or "Your order". */
  items?: { description: string; quantity: number; amount: string }[];
  subtotal?: string;
  discount?: string;
  tax?: string;
  payments?: { label: string; amount: string; status: string }[];
}

export interface PortalOrderItem {
  size_id: string;
  quantity?: number;
}

export interface PortalQuote {
  lines: {
    size_id: string; product_id: string; name: string; size_label: string; quantity: number;
    unit_price: string; total: string; needs_provider_approval: boolean;
  }[];
  /** True when a provider reviews the order before it's ready (the card is authorized, charged on approval). */
  needs_provider_approval: boolean;
  /** Plain words to show the client when it does. */
  notice: string;
  subtotal: string;
  tax: string;
  total: string;
}

export interface PortalOrder {
  id: string;
  number: string;
  status: string;
  payment_status: string;
  total: string;
  pickup: boolean;
  needs_provider_approval: boolean;
  notice: string;
}

function bearer(client: DashClient): { Authorization: string } {
  const token = client.auth._accessToken;
  if (!token) throw new Error("Not authenticated");
  return { Authorization: `Bearer ${token}` };
}

function key(): string {
  const c: any = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export class PortalModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  private url(path = ""): string {
    return `${this.client.baseURL}/api/storefront/portal${path}`;
  }

  private get<T>(path: string): Promise<T> {
    return this.client._fetch(this.url(path), { headers: bearer(this.client) });
  }

  private post<T>(path: string, body: unknown): Promise<T> {
    return this.client._fetch(this.url(path), {
      method: "POST",
      headers: bearer(this.client),
      body: JSON.stringify(body ?? {}),
    });
  }

  /** The signed-in client's greeting, the practice's cancel/move window and what's waiting. */
  home(): Promise<PortalHome> {
    return this.get("");
  }

  /** Treatments the client can book online. */
  services(): Promise<{ services: PortalService[] }> {
    return this.get("/services");
  }

  /** Open start times for one treatment on one day (YYYY-MM-DD, the practice's time zone). */
  availability(serviceId: string, date?: string): Promise<{ date: string; service_id: string; slots: string[]; closed: string | null }> {
    const q = new URLSearchParams({ service: serviceId });
    if (date) q.set("date", date);
    return this.get(`/availability?${q.toString()}`);
  }

  /** The client's visits: upcoming (soonest first) or past (latest first). */
  appointments(when: "upcoming" | "past" = "upcoming"): Promise<{ appointments: PortalVisit[]; when: string }> {
    return this.get(`/appointments?when=${seg(when)}`);
  }

  /** Book a treatment at a start from availability(). A deposit, when the treatment has one, is taken from the
   * card on file; if it can't be, nothing is booked. Retrying with the same idempotency_key books once. */
  book(input: { service_id: string; start: string; idempotency_key?: string }): Promise<{ appointment: PortalVisit }> {
    return this.post("/appointments", { ...input, idempotency_key: input.idempotency_key ?? key() });
  }

  /** Move a visit (outside the practice's window only: `can_reschedule`). */
  reschedule(appointmentId: string, start: string): Promise<{ appointment: PortalVisit }> {
    return this.post(`/appointments/${encodeURIComponent(appointmentId)}/reschedule`, { start });
  }

  /** Cancel a visit (outside the practice's window only: `can_cancel`). Its deposit is given back. */
  cancel(appointmentId: string): Promise<{ appointment: PortalVisit }> {
    return this.post(`/appointments/${encodeURIComponent(appointmentId)}/cancel`, {});
  }

  /** Documents to sign, forms sent to the client, and forms their upcoming visits need. */
  documents(): Promise<{ documents: PortalDocument[] }> {
    return this.get("/documents");
  }

  /** A fresh link to sign a document or fill a form (the newest link is the one that works). Open it in the
   * same tab or a new one; it expires. */
  openDocument(doc: Pick<PortalDocument, "kind" | "id" | "appointment_id">): Promise<{ url: string }> {
    return this.post("/documents/open", { kind: doc.kind, id: doc.id, appointment_id: doc.appointment_id });
  }

  /** Memberships with credits left, packages with sessions left, gift cards and account credit. Read only. */
  wallet(): Promise<{ wallet: PortalWallet }> {
    return this.get("/wallet");
  }

  /** The client's cards on file. `cards_available` is false when payments can't be reached. */
  cards(): Promise<{ cards: PortalCard[]; cards_available: boolean }> {
    return this.get("/cards");
  }

  /** What the client paid for, newest first. */
  receipts(): Promise<{ receipts: PortalReceipt[] }> {
    return this.get("/receipts");
  }

  /** One receipt with its lines and payments. */
  receipt(orderId: string): Promise<{ receipt: PortalReceipt }> {
    return this.get(`/receipts/${encodeURIComponent(orderId)}`);
  }

  /** Prices and totals before ordering, and whether a provider reviews the order first. */
  quoteOrder(items: PortalOrderItem[]): Promise<PortalQuote> {
    return this.post("/orders/quote", { items });
  }

  /** Order products for pickup at the practice, paid with a card on file (the default one unless profile_ref).
   * A product that needs a provider's approval is authorized now and charged only once approved. */
  placeOrder(items: PortalOrderItem[], options: { profile_ref?: string; idempotency_key?: string } = {}): Promise<{ order: PortalOrder }> {
    return this.post("/orders", { items, profile_ref: options.profile_ref, idempotency_key: options.idempotency_key ?? key() });
  }
}
