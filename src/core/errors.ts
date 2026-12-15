/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * One error type for everything the API (or the network) can do wrong.
 *
 * Compatible with v1: v1 threw a plain Error with `.status` and `.details`
 * (the parsed body) and a message taken from `body.message || body.error`.
 * DashApiError is still an Error with the same three, plus a stable `code`,
 * the request method and path (never the query string, which can carry
 * identifiers), and whether a retry could help.
 */

export type DashErrorCode =
  | "network_error"
  | "timeout"
  | "aborted"
  | "invalid_response"
  | string;

export interface DashApiErrorInit {
  message: string;
  status: number;
  code: DashErrorCode;
  details?: any;
  method?: string;
  url?: string;
  requestId?: string | null;
  retryable?: boolean;
  cause?: unknown;
}

/** Strip the query string and fragment: they can carry customer identifiers. */
export function pathOnly(url: string | undefined): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(url).split(/[?#]/)[0];
  }
}

export class DashApiError extends Error {
  /** HTTP status; 0 when no response arrived (network error, timeout, abort). */
  readonly status: number;
  /** `body.error` from the API when present, else one of the SDK codes. */
  readonly code: DashErrorCode;
  /** The parsed response body (v1's `error.details`). `{}` when there was none. */
  readonly details: any;
  /** Per-field validation reasons from a 422 (`details.fields`), for forms and surveys. */
  readonly fields?: Record<string, string>;
  readonly method: string;
  /** Request URL without query string or fragment. */
  readonly url: string;
  /** `X-Request-Id` from the response, when the API sent one. */
  readonly requestId: string | null;
  /** Whether repeating the same request could succeed (5xx gateway errors, 429, timeouts). */
  readonly retryable: boolean;

  constructor(init: DashApiErrorInit) {
    super(init.message);
    this.name = "DashApiError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details ?? {};
    this.method = (init.method || "GET").toUpperCase();
    this.url = pathOnly(init.url);
    this.requestId = init.requestId ?? null;
    this.retryable = init.retryable ?? false;
    const fields = this.details && typeof this.details === "object" ? this.details.fields : undefined;
    if (fields && typeof fields === "object") this.fields = fields;
    if (init.cause !== undefined) {
      try {
        Object.defineProperty(this, "cause", { value: init.cause, enumerable: false, configurable: true });
      } catch {
        /* older runtimes */
      }
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isDashApiError(err: unknown): err is DashApiError {
  return err instanceof DashApiError || (!!err && typeof err === "object" && (err as any).name === "DashApiError");
}

/**
 * Some services (emails, Tag Manager) answer `{ error: "<sentence>", code: "<code>" }`. The
 * transport takes `code` from `error`, so put the server's real code back on the error
 * (`personal_mailbox_api_disabled`, `coming_soon`, `parse_error`...); the sentence stays the message.
 */
export function withServerCode(err: unknown): unknown {
  if (!isDashApiError(err)) return err;
  const code = err.details && typeof err.details === "object" ? err.details.code : undefined;
  if (typeof code !== "string" || !code || code === err.code) return err;
  return new DashApiError({
    message: err.message,
    status: err.status,
    code,
    details: err.details,
    method: err.method,
    url: err.url,
    requestId: err.requestId,
    retryable: err.retryable,
    cause: err,
  });
}

/**
 * `admin.sendEmail` from a person's own address that its owner has not opened to the API (403).
 * The API sends from shared addresses (info@, orders@, the organization's free address...); the
 * person turns on Allow API Access in DashForDevs Emails (Mailboxes, the address, API Access).
 */
export const PERSONAL_MAILBOX_API_DISABLED = "personal_mailbox_api_disabled";

export function isPersonalMailboxApiDisabledError(err: unknown): err is DashApiError {
  return isDashApiError(err) && err.code === PERSONAL_MAILBOX_API_DISABLED;
}

/** The code payments answers (409) when a customer tries to remove their only saved card. */
export const LAST_PAYMENT_METHOD = "last_payment_method";

/**
 * `paymentMethods.remove` on the customer's only saved card: refused (409). The
 * message is the server's sentence for the page ("Add another card before
 * removing this one."). Still a DashApiError (same `name`, status, code and
 * details), so existing `catch` blocks keep working.
 */
export class LastPaymentMethodError extends DashApiError {
  declare readonly code: typeof LAST_PAYMENT_METHOD;

  constructor(from: DashApiError) {
    super({
      message: from.message || "Add another card before removing this one.",
      status: from.status,
      code: LAST_PAYMENT_METHOD,
      details: from.details,
      method: from.method,
      url: from.url,
      requestId: from.requestId,
      retryable: false,
      cause: from,
    });
  }
}

export function isLastPaymentMethodError(err: unknown): err is LastPaymentMethodError {
  return isDashApiError(err) && err.code === LAST_PAYMENT_METHOD;
}
