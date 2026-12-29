/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * A locked organization's site (DashForDevs admin > Lock).
 *
 * papi puts `X-DFD-Org-Locked: 1` on every answer to that organization's key, errors
 * included, and its ping also says `organization.is_locked`. In a browser either one
 * sends the visitor to dashfordevs.com. On a server there is no page to move: the
 * client's start-up ping does it once the page is in the browser.
 */

export const LOCKED_HEADER = "x-dfd-org-locked";
export const LOCKED_URL = "https://dashfordevs.com/";

/**
 * Hosts that ARE the destination: sending them there again would reload for ever.
 * Only these two. Client sites live on *.apps.dashfordevs.com and must still leave.
 */
const DESTINATION_HOSTS = new Set(["dashfordevs.com", "www.dashfordevs.com"]);

type HeaderSource = { get?: (name: string) => string | null } | null | undefined;

/** Whether this answer says the organization is locked. */
export function saysLocked(headers: HeaderSource, body?: any): boolean {
  if (headers?.get?.(LOCKED_HEADER) === "1") return true;
  return body?.organization?.is_locked === true;
}

/** In a browser: go to dashfordevs.com (replacing the page in history). Whether it did. */
export function leaveLockedSite(): boolean {
  if (typeof window === "undefined" || !window.location) return false;
  if (DESTINATION_HOSTS.has((window.location.hostname || "").toLowerCase())) return false;
  window.location.replace(LOCKED_URL);
  return true;
}
