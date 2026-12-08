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
