/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * dash.admin.sendEmail: the emails API with the client's one sk_ key
 * (X-API-Key), at papi /emails/v1/. There is no separate emails key.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { PAPI, loadV2, recorder, withGlobalFetch } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

describe("admin emails", () => {
  it("sends with X-API-Key to /emails/v1/emails, template + data and Idempotency-Key", async () => {
    const { calls, fetchMock } = recorder(() => ({ status: 201, body: { id: "msg__1", status: "queued" } }));
    const sent = await withGlobalFetch(fetchMock, async () => {
      const d = new V2.DashClient({ apiKey: "sk_live_x" });
      return d.admin.sendEmail(
        { from: "hi@example.com", to: "pat@example.com", template: "lead-intro", data: { business: "Acme" } },
        { idempotencyKey: "lead-1-step-1" },
      );
    });
    expect(sent.id).toBe("msg__1");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe(`${PAPI}/emails/v1/emails`);
    expect(calls[0].headers["x-api-key"]).toBe("sk_live_x");
    expect(calls[0].headers["authorization"]).toBeUndefined();
    expect(calls[0].body).toEqual({ from: "hi@example.com", to: "pat@example.com", template: "lead-intro", data: { business: "Acme" } });
    const init = fetchMock.mock.calls[0][1];
    const raw = init.headers instanceof Headers ? Object.fromEntries(init.headers.entries()) : init.headers;
    expect(raw["Idempotency-Key"] ?? raw["idempotency-key"]).toBe("lead-1-step-1");
  });

  it("a personal from address its owner has not opened: the server's code, its sentence as the message", async () => {
    const sentence = "That address is a person's own mailbox, and API access to it is off.";
    const { fetchMock } = recorder(() => ({
      status: 403,
      body: { error: sentence, code: "personal_mailbox_api_disabled" },
    }));
    const err = await withGlobalFetch(fetchMock, async () => {
      const d = new V2.DashClient({ apiKey: "sk_live_x" });
      return d.admin.sendEmail({ from: "jane@example.com", to: "pat@example.com", subject: "Hi", text: "x" }).catch((e: any) => e);
    });
    expect(V2.isDashApiError(err)).toBe(true);
    expect(err.status).toBe(403);
    expect(err.code).toBe("personal_mailbox_api_disabled");
    expect(err.code).toBe(V2.PERSONAL_MAILBOX_API_DISABLED);
    expect(V2.isPersonalMailboxApiDisabledError(err)).toBe(true);
    expect(err.message).toBe(sentence);
    expect(err.retryable).toBe(false);
  });

  it("other send errors keep working as before", async () => {
    const { fetchMock } = recorder(() => ({ status: 400, body: { error: "Unknown sending address.", code: "invalid" } }));
    const err = await withGlobalFetch(fetchMock, async () => {
      const d = new V2.DashClient({ apiKey: "sk_live_x" });
      return d.admin.sendEmail({ from: "nobody@example.com", to: "pat@example.com" }).catch((e: any) => e);
    });
    expect(err.status).toBe(400);
    expect(err.code).toBe("invalid");
    expect(err.message).toBe("Unknown sending address.");
    expect(V2.isPersonalMailboxApiDisabledError(err)).toBe(false);
  });

  it("reads status and mailboxes", async () => {
    const { calls, fetchMock } = recorder(() => ({ body: { id: "msg__1", status: "delivered", mailboxes: [] } }));
    await withGlobalFetch(fetchMock, async () => {
      const d = new V2.DashClient({ apiKey: "sk_live_x" });
      await d.admin.getEmail("msg__1");
      await d.admin.listMailboxes();
    });
    expect(calls.map((c) => c.url)).toEqual([`${PAPI}/emails/v1/emails/msg__1`, `${PAPI}/emails/v1/mailboxes`]);
    expect(calls.every((c) => c.headers["x-api-key"] === "sk_live_x")).toBe(true);
  });
});
