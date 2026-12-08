/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The dash.meetings module: lets a guest preview and join an organization's video meeting from the
 * business's own site through papi, with consent to the policies.
 */

/**
 * Video visits on the business's own website: a guest joins one of the organization's meetings from the
 * site, not from a dashfordevs.com link (papi /api/storefront/meetings, meet.dashfordevs.com's guest door,
 * 2026-11-29: telehealth, a patient joining from the clinic's site).
 *
 *   const visit = await dash.meetings.preview(code, token);   // title, host, the policies to agree to
 *   const seat = await dash.meetings.join(code, token, {
 *     name: "Pat Patient",
 *     consent: { privacy: true, terms: true, site_policies: ["https://clinic.example/privacy"] },
 *   });
 *   // seat.meeting + seat.attendee: what amazon-chime-sdk-js joins with. Or render <DashVideoVisit>.
 *   const { people } = await dash.meetings.roster(code, seat.seat); // names for the tiles, every 8 s
 *   await dash.meetings.leave(code, seat.seat);
 *
 * `code` is the meeting's "abc-defg-hij"; `token` its guest-link secret (the host's "Guest link" in Meet, or the
 * token in it). The site's publishable key decides the organization: only its own meetings answer, and only while
 * the host lets guests in. No customer sign-in is needed. The guest must agree to DashForDevs' privacy policy and
 * terms (`visit.policies`) and the site's own (`site_policies`, https only): meet keeps that with the seat. Their
 * name is kept while they are in the room. Video and audio go between the browser and Amazon Chime.
 */
import type { DashClient } from "../client.js";

export const MEETING_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;

export interface MeetingPreview {
  title: string;
  host_name: string | null;
  status: "scheduled" | "live" | "ended";
  /** DashForDevs' policies the guest agrees to (show them, with the site's own). */
  policies: { privacy: string; terms: string };
}

export interface GuestConsent {
  privacy: true;
  terms: true;
  /** The site's own policies the guest also agreed to: https addresses, up to four. */
  site_policies?: string[];
}

export interface MeetingSeat {
  /** The Chime meeting and attendee: what amazon-chime-sdk-js's MeetingSessionConfiguration takes. */
  meeting: Record<string, unknown> & { MeetingId: string };
  attendee: Record<string, unknown> & { AttendeeId: string };
  /** This seat, signed by DashForDevs for a day: leave and roster with it. */
  seat: string;
  name: string;
  title: string;
}

function check(code: string, token: string): void {
  if (!MEETING_CODE.test(code)) throw new Error("code is the meeting's code, like abc-defg-hij");
  if (!token) throw new Error("token is the meeting's guest link token");
}

export class MeetingsModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  private url(code: string, step = ""): string {
    return `${this.client.baseURL}/api/storefront/meetings/${code}/guest${step ? `/${step}` : ""}`;
  }

  private post<T>(code: string, step: string, body: Record<string, unknown>): Promise<T> {
    return this.client._fetch(this.url(code, step), { method: "POST", body: JSON.stringify(body) });
  }

  /** What the guest sees before agreeing: the meeting's title, its host and the policies. */
  async preview(code: string, token: string): Promise<MeetingPreview> {
    check(code, token);
    return this.post(code, "", { token });
  }

  /** A seat in the room, once the guest gave a name and agreed to the policies. */
  async join(code: string, token: string, guest: { name: string; consent: GuestConsent }): Promise<MeetingSeat> {
    check(code, token);
    const name = (guest?.name ?? "").trim();
    if (!name || name.length > 60) throw new Error("name is required (up to 60 characters)");
    if (guest?.consent?.privacy !== true || guest?.consent?.terms !== true) {
      throw new Error("the guest must agree to the privacy policy and the terms first");
    }
    const site = (guest.consent.site_policies ?? []).filter((u) => typeof u === "string" && u.startsWith("https://"));
    return this.post(code, "join", { token, name, consent: { privacy: true, terms: true, site_policies: site.slice(0, 4) } });
  }

  /** Names for the tiles, by Chime attendee id; also tells DashForDevs the seat is still there. */
  async roster(code: string, seat: string): Promise<{ people: Record<string, string> }> {
    return this.post(code, "roster", { seat });
  }

  /** The guest left: the seat closes (and their name goes with it). */
  async leave(code: string, seat: string): Promise<{ ok: true }> {
    return this.post(code, "leave", { seat });
  }
}
