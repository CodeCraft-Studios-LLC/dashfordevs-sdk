/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Free booking times, worked out from what the calendar API gives a site:
 * business hours, days off and the times already booked.
 *
 * Everything is calendar wall-clock time ("2026-12-01T09:00:00", no offset),
 * the form `calendar/availability` answers in and `calendar/book` accepts, so
 * the arithmetic never meets a time-zone offset. Only "now" is turned into the
 * calendar's time, to drop times already past.
 */

export interface BusinessDay {
  enabled?: boolean;
  open?: string;
  close?: string;
}

export interface DayOffRow {
  start_date: string;
  end_date: string;
  recurring_yearly?: boolean;
}

export interface BookedSlot {
  start: string;
  end?: string | null;
  all_day?: boolean;
}

export interface FreeSlot {
  /** Calendar wall-clock time, pass it to `calendar.book({ start, end })` as is. */
  start: string;
  end: string;
}

const DAY_KEYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The same week sites assumed before the store set its hours. */
const DEFAULT_HOURS: BusinessDay = { enabled: true, open: "09:00", close: "17:00" };

export const isDate = (s: unknown): s is string => typeof s === "string" && DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const isMonth = (s: unknown): s is string => typeof s === "string" && MONTH.test(s) && isDate(`${s}-01`);

/** Wall-clock "YYYY-MM-DD[THH:MM[:SS]]" as milliseconds on a UTC line (offset-free arithmetic). */
function wall(s: string): number {
  const [d, t = "00:00:00"] = s.split("T");
  const [hh = "0", mm = "0", ss = "0"] = t.split(":");
  return Date.parse(`${d}T${hh.padStart(2, "0")}:${mm.padStart(2, "0")}:${String(ss).slice(0, 2).padStart(2, "0")}Z`);
}

function fmt(ms: number): string {
  return new Date(ms).toISOString().slice(0, 19);
}

function minutes(hhmm: string | undefined): number | null {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Every date from `from` to `to` inclusive. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = wall(from); t <= wall(to); t += DAY) out.push(fmt(t).slice(0, 10));
  return out;
}

/** The months ("YYYY-MM") the dates fall in, in order. */
export function monthsOf(dates: string[]): string[] {
  return Array.from(new Set(dates.map((d) => d.slice(0, 7))));
}

/** Last day of a month, "YYYY-MM-DD". */
export function lastOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return fmt(Date.UTC(y, m, 0)).slice(0, 10);
}

function isDayOff(date: string, rows: DayOffRow[]): boolean {
  const md = date.slice(5);
  return rows.some((o) => {
    if (!o || !o.start_date || !o.end_date) return false;
    if (!o.recurring_yearly) return date >= o.start_date.slice(0, 10) && date <= o.end_date.slice(0, 10);
    const a = o.start_date.slice(5, 10);
    const b = o.end_date.slice(5, 10);
    // Dec 24 - Jan 2 wraps the new year.
    return a <= b ? md >= a && md <= b : md >= a || md <= b;
  });
}

/** "Now" as wall-clock milliseconds in `timeZone` (UTC when the zone is unknown). */
export function wallNow(now: Date, timeZone?: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone || "UTC",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(now);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || "00";
    return Date.parse(`${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}Z`);
  } catch {
    return now.getTime();
  }
}

export function computeFreeSlots(input: {
  dates: string[];
  businessHours?: Record<string, BusinessDay> | null;
  daysOff?: DayOffRow[];
  booked?: BookedSlot[];
  allowOverlapping?: boolean;
  /** Minutes per booking. */
  duration: number;
  /** Minutes between one start and the next. */
  step: number;
  /** Wall-clock ms; nothing starts before it. */
  earliest?: number;
}): FreeSlot[] {
  const { dates, duration, step } = input;
  const hours = input.businessHours && Object.keys(input.businessHours).length ? input.businessHours : null;
  const daysOff = input.daysOff || [];
  // A booking with no end holds one booking's length; an all-day one its whole day.
  const taken = input.allowOverlapping
    ? []
    : (input.booked || [])
        .filter((b) => b && typeof b.start === "string")
        .map((b) => {
          if (b.all_day) {
            const day = wall(b.start.slice(0, 10));
            const last = b.end ? wall(String(b.end).slice(0, 10)) : day;
            return [day, Math.max(last, day) + DAY] as const;
          }
          const a = wall(b.start);
          const z = b.end ? wall(String(b.end)) : a + duration * MINUTE;
          return [a, Math.max(z, a + 1)] as const;
        });

  const out: FreeSlot[] = [];
  for (const date of dates) {
    if (isDayOff(date, daysOff)) continue;
    const weekday = new Date(wall(date)).getUTCDay();
    const day = hours ? hours[DAY_KEYS[weekday]] : weekday >= 1 && weekday <= 5 ? DEFAULT_HOURS : null;
    if (!day || day.enabled === false) continue;
    const open = minutes(day.open);
    const close = minutes(day.close);
    if (open === null || close === null || close <= open) continue;
    const base = wall(date);
    for (let m = open; m + duration <= close; m += step) {
      const a = base + m * MINUTE;
      const z = a + duration * MINUTE;
      if (input.earliest !== undefined && a < input.earliest) continue;
      if (taken.some(([s, e]) => a < e && z > s)) continue;
      out.push({ start: fmt(a), end: fmt(z) });
    }
  }
  return out;
}
