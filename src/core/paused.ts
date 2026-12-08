/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * "Pause payments" (organizations, General > Storefront; papi from 2026-11-30).
 *
 * While a store has paused payments, papi refuses the routes that place an order
 * or take a payment (423, error "payments_paused") and its ping says
 * `payments_paused: true`. A shopper on a checkout page is sent back to the home
 * page rather than left filling in a form that cannot be sent: on load (the
 * client's start-up ping) and when a checkout call comes back refused.
 */

export const PAYMENTS_PAUSED = "payments_paused";

/** /checkout, /checkout/..., /shop/checkout: any path with a "checkout" segment. */
export function isCheckoutPath(pathname: string): boolean {
  return /(^|\/)checkout(\/|$)/i.test(pathname);
}

/** In a browser on a checkout page: go home (replacing it in history). Whether it did. */
export function leaveCheckout(home = "/"): boolean {
  if (typeof window === "undefined" || !window.location) return false;
  if (!isCheckoutPath(window.location.pathname || "")) return false;
  window.location.replace(home);
  return true;
}
