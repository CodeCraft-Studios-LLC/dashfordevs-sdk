/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * The two-step sign-in of an organization with HIPAA on: the password and a
 * code sent to the mailbox. The server hands back a short-lived token after
 * the first step; the SDK keeps it, so a site calls the same methods as ever.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { PAPI, loadV2, recorder } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
});

const SIGNED_IN = {
  access_token: "access_9",
  refresh_token: "refresh_9",
  token_type: "Bearer",
  expires_in: 604800,
  customer: { id: "cus__1", email: "a@b.co" },
};

describe("two-step sign-in (an organization with HIPAA on)", () => {
  it("the password, then the emailed code", async () => {
    const { fetchMock, calls } = recorder((url) => {
      if (url.endsWith("/auth/login")) {
        return { body: { mfa_required: true, email: "a@b.co", mfa_token: "step_1", message: "Verification code sent to your email" } };
      }
      return { body: SIGNED_IN };
    });
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });

    const step = await d.auth.login({ email: "a@b.co", password: "pw123456" });
    expect(step.mfa_required).toBe(true);
    expect(d.auth.isAuthenticated).toBe(false);

    await d.auth.verifyOTP("a@b.co", "123456");
    expect(calls[1].url).toBe(`${PAPI}/api/storefront/auth/verify-otp`);
    expect(calls[1].body).toEqual({ email: "a@b.co", code: "123456", mfa_token: "step_1" });
    expect(d.auth.isAuthenticated).toBe(true);
    expect(d.auth.token).toBe("access_9");

    // The step token is spent: a later code sign-in does not send it again.
    await d.auth.verifyOTP("a@b.co", "654321");
    expect(calls[2].body).toEqual({ email: "a@b.co", code: "654321" });
  });

  it("a first sign-in: the code, then a new password", async () => {
    const { fetchMock, calls } = recorder((url) => {
      if (url.endsWith("/auth/verify-otp")) {
        return { body: { password_setup_required: true, email: "a@b.co", setup_token: "setup_1", message: "Create a password to finish signing in." } };
      }
      if (url.endsWith("/auth/set-password")) return { body: { message: "Password set successfully", ...SIGNED_IN } };
      return { body: { message: "Verification code sent to your email", email: "a@b.co" } };
    });
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });

    await d.auth.requestOTP("a@b.co");
    const step = await d.auth.verifyOTP("a@b.co", "123456");
    expect(step.password_setup_required).toBe(true);
    expect(d.auth.token).toBeNull();
    expect(d.auth.isAuthenticated).toBe(false);

    await d.auth.setPassword("a-long-password");
    expect(calls[2].url).toBe(`${PAPI}/api/storefront/auth/set-password`);
    expect(calls[2].body).toEqual({ password: "a-long-password", setup_token: "setup_1" });
    expect(calls[2].headers.authorization).toBeUndefined();
    expect(d.auth.token).toBe("access_9");
    expect(d.auth.refreshToken).toBe("refresh_9");
    expect(d.auth.isAuthenticated).toBe(true);

    // Signed in now: the same method is the ordinary "change my password" again.
    await d.auth.setPassword("another-long-password");
    expect(calls[3].body).toEqual({ password: "another-long-password" });
    expect(calls[3].headers.authorization).toBe("Bearer access_9");
  });

  it("an ordinary store signs in as before", async () => {
    const { fetchMock, calls } = recorder(() => ({ body: SIGNED_IN }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await d.auth.login({ email: "a@b.co", password: "pw123456" });
    expect(d.auth.isAuthenticated).toBe(true);
    await d.auth.verifyOTP({ email: "a@b.co", code: "123456" });
    expect(calls[1].body).toEqual({ email: "a@b.co", code: "123456" });
  });

  it("setPassword without a session or a pending first sign-in is refused locally", async () => {
    const { fetchMock, calls } = recorder();
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await expect(d.auth.setPassword("a-long-password")).rejects.toThrow("Not authenticated");
    expect(calls.length).toBe(0);
  });

  it("signing out forgets a half-finished sign-in", async () => {
    const { fetchMock, calls } = recorder((url) => {
      if (url.endsWith("/auth/login")) return { body: { mfa_required: true, email: "a@b.co", mfa_token: "step_1" } };
      return { body: SIGNED_IN };
    });
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await d.auth.login({ email: "a@b.co", password: "pw123456" });
    await d.auth.logout();
    await d.auth.verifyOTP("a@b.co", "123456");
    expect(calls[calls.length - 1].body).toEqual({ email: "a@b.co", code: "123456" });
  });
});

describe("sign-up consents", () => {
  const CONSENT = {
    accepted_terms: true,
    terms_version: "2026-12",
    privacy_version: "2026-12",
    acknowledged_privacy_notice: true,
    privacy_notice_version: "npp-1.0",
    source: "signup",
  };
  const client = (handler?: any) => {
    const { fetchMock, calls } = recorder(handler || (() => ({ body: SIGNED_IN })));
    return { d: new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock }), calls };
  };

  it("requestOTP sends them beside the options it already had", async () => {
    const { d, calls } = client(() => ({ body: { message: "Verification code sent to your email", email: "a@b.co" } }));
    await d.auth.requestOTP("a@b.co", { accepts_marketing: false, captcha_token: "c", ...CONSENT });
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/auth/request-otp`);
    expect(calls[0].body).toEqual({ email: "a@b.co", accepts_marketing: false, captcha_token: "c", ...CONSENT });
  });

  it("verifyOTP sends them: a third argument, or beside email and code", async () => {
    const { d, calls } = client();
    await d.auth.verifyOTP("a@b.co", "123456", CONSENT);
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/auth/verify-otp`);
    expect(calls[0].body).toEqual({ email: "a@b.co", code: "123456", ...CONSENT });
    await d.auth.verifyOTP({ email: "a@b.co", code: "123456", ...CONSENT });
    expect(calls[1].body).toEqual({ email: "a@b.co", code: "123456", ...CONSENT });
    expect(d.auth.isAuthenticated).toBe(true);
  });

  it("only what was given is sent: a flag when true, a label when not empty", async () => {
    const { d, calls } = client();
    await d.auth.requestOTP("a@b.co", { acknowledged_privacy_notice: true });
    expect(calls[0].body).toEqual({ email: "a@b.co", acknowledged_privacy_notice: true });
    await d.auth.requestOTP("a@b.co", { accepted_terms: false, acknowledged_privacy_notice: false, terms_version: "", source: "" });
    expect(calls[1].body).toEqual({ email: "a@b.co" });
    await d.auth.verifyOTP("a@b.co", "123456", { accepted_terms: true, source: "checkout" });
    expect(calls[2].body).toEqual({ email: "a@b.co", code: "123456", accepted_terms: true, source: "checkout" });
    await d.auth.verifyOTP({ email: "a@b.co", code: "123456", unknown_field: "x" } as any);
    expect(calls[3].body).toEqual({ email: "a@b.co", code: "123456" });
  });

  it("the calls a site makes today send exactly what they sent", async () => {
    const { d, calls } = client();
    await d.auth.requestOTP("a@b.co");
    await d.auth.requestOTP("a@b.co", {});
    await d.auth.requestOTP("a@b.co", { accepts_marketing: true, captcha_token: "c" });
    await d.auth.verifyOTP("a@b.co", "123456");
    await d.auth.verifyOTP({ email: "a@b.co", code: "123456" });
    await d.auth.verifyOTP("a@b.co", "123456", undefined);
    expect(calls.map((c) => c.body)).toEqual([
      { email: "a@b.co" },
      { email: "a@b.co" },
      { email: "a@b.co", accepts_marketing: true, captcha_token: "c" },
      { email: "a@b.co", code: "123456" },
      { email: "a@b.co", code: "123456" },
      { email: "a@b.co", code: "123456" },
    ]);
  });

  it("the second step of a two-step sign-in still carries its token", async () => {
    const { d, calls } = client((url: string) =>
      url.endsWith("/auth/login") ? { body: { mfa_required: true, email: "a@b.co", mfa_token: "step_1" } } : { body: SIGNED_IN }
    );
    await d.auth.login({ email: "a@b.co", password: "pw123456" });
    await d.auth.verifyOTP("a@b.co", "123456", { acknowledged_privacy_notice: true });
    expect(calls[1].body).toEqual({ email: "a@b.co", code: "123456", acknowledged_privacy_notice: true, mfa_token: "step_1" });
  });

  it("an organization with HIPAA on refuses an account without the notice: the code and the sentence reach the site", async () => {
    const refusal = { error: "privacy_notice_required", message: "Please acknowledge the Notice of Privacy Practices to create an account." };
    const { d } = client(() => ({ status: 400, body: refusal }));
    const err: any = await d.auth.requestOTP("a@b.co", { accepted_terms: true }).catch((e: any) => e);
    expect(err).toBeInstanceOf(V2.DashApiError);
    expect(err.status).toBe(400);
    expect(err.code).toBe("privacy_notice_required");
    expect(err.message).toBe(refusal.message);
    expect(err.details).toEqual(refusal);
    const again: any = await d.auth.verifyOTP("a@b.co", "123456").catch((e: any) => e);
    expect(again.code).toBe("privacy_notice_required");
    expect(d.auth.isAuthenticated).toBe(false);
  });
});

describe("a customer's own sent form (getFormResponse)", () => {
  const RECORD = {
    form: { slug: "patient-intake", title: "Patient Intake", description: "", kind: "intake", fields: [{ name: "allergies", label: "Allergies", type: "text" }] },
    response: {
      id: "sresp__1",
      created_at: "2026-12-30T10:00:00+00:00",
      answers: { allergies: "None" },
      signatures: [{ field_name: "signature", value: "data:image/png;base64,AAAA" }],
    },
  };

  it("reads it with the customer's token and answers it as papi sent it", async () => {
    const { fetchMock, calls } = recorder(() => ({ body: RECORD }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    d.auth.setToken("access_tok", "refresh_tok");

    expect(await d.auth.getFormResponse("patient-intake")).toEqual(RECORD);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("GET");
    expect(calls[0].url).toBe(`${PAPI}/api/storefront/forms/patient-intake/response`);
    expect(calls[0].headers.authorization).toBe("Bearer access_tok");
    expect(calls[0].headers["x-api-key"]).toBe("pk_test_x");
    expect(calls[0].body == null).toBe(true);
  });

  it("asks nothing without a session or a slug, and passes the server's refusal on", async () => {
    const { fetchMock, calls } = recorder(() => ({ status: 404, body: { error: "no_response", message: "You have not sent this form." } }));
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    await expect(d.auth.getFormResponse("patient-intake")).rejects.toThrow("Not authenticated");
    d.auth.setToken("access_tok", "refresh_tok");
    await expect(d.auth.getFormResponse("")).rejects.toThrow("slug must be a non-empty string");
    expect(calls).toHaveLength(0);

    const refused: any = await d.auth.getFormResponse("patient-intake").catch((e: any) => e);
    expect(refused.status).toBe(404);
    expect(calls).toHaveLength(1);
  });
});

describe("the customer's consents and an order's forms are answered as papi sent them", () => {
  const CONSENTS = {
    terms: { accepted_at: "2026-12-30T10:00:00Z", terms_version: "2026-12", privacy_version: "2026-12", source: "signup" },
    privacy_notice: { acknowledged_at: null, version: "" },
    marketing: { accepts: false, consent_at: null, source: "" },
  };
  const ORDER = {
    id: "ord__1",
    order_number: 1001,
    approval_status: "pending",
    forms: [
      { form_id: "frm__1", slug: "intake", title: "Intake", kind: "intake", submitted: false, submitted_at: null, products: ["BPC-157"] },
      { form_id: "frm__2", slug: null, title: null, kind: null, submitted: null, submitted_at: null, products: [] },
    ],
  };

  it("getProfile, getOrders and getOrder", async () => {
    const { fetchMock } = recorder((url) => {
      if (url.endsWith("/auth/me")) return { body: { customer: { id: "cus__1", email: "a@b.co", consents: CONSENTS } } };
      if (url.endsWith("/auth/orders/ord__1")) return { body: { order: ORDER } };
      return { body: { orders: [ORDER, { id: "ord__2", order_number: 1002, approval_status: null, forms: [] }], pagination: { total: 2 } } };
    });
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    d.auth.setToken("access_tok", "refresh_tok");

    expect((await d.auth.getProfile()).customer.consents).toEqual(CONSENTS);
    expect(d.auth.customer.consents).toEqual(CONSENTS);
    const { orders } = await d.auth.getOrders();
    expect(orders[0]).toEqual(ORDER);
    expect(orders[1].approval_status).toBeNull();
    expect((await d.auth.getOrder("ord__1")).order).toEqual(ORDER);
  });
});
