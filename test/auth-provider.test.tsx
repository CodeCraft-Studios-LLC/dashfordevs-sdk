/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

// @vitest-environment jsdom
/**
 * AuthProvider follows the two-step sign-in of an organization with HIPAA on
 * (or a customer who turned two-factor on) and refreshes an expired access
 * token instead of signing the customer out. The server decides when a second
 * step is wanted; the SDK never asks for one on its own.
 */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { PAPI, loadV2, recorder } from "./helpers";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let V2: any;
let R: any;
beforeAll(async () => {
  V2 = await loadV2();
  R = await import("../dist/react/index.js");
  (window as any).__dash4devsConsoleWarned = true;
});
afterEach(() => localStorage.clear());

const CUSTOMER = { id: "cus__1", email: "a@b.co", first_name: "Ada" };
const SIGNED_IN = { access_token: "access_9", refresh_token: "refresh_9", token_type: "Bearer", expires_in: 604800, customer: CUSTOMER };
const EXPIRED = { status: 401, body: { error: "Token has expired" } };

async function mount(dash: any) {
  let ctx: any;
  function Probe() {
    ctx = R.useAuth();
    return null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  await act(async () => {
    createRoot(host).render(
      <R.AuthProvider client={dash}>
        <Probe />
      </R.AuthProvider>
    );
  });
  await act(async () => {});
  return () => ctx;
}

describe("AuthProvider: the second sign-in step", () => {
  it("password, then the emailed code: nothing is stored until both are shown", async () => {
    const { fetchMock, calls } = recorder((url) => {
      if (url.endsWith("/auth/login")) return { body: { mfa_required: true, email: "a@b.co", mfa_token: "step_1" } };
      if (url.endsWith("/auth/verify-otp")) return { body: SIGNED_IN };
      return { body: { customer: CUSTOMER } };
    });
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const signedIn: any[] = [];
    let ctx: any;
    function Probe() {
      ctx = R.useAuth();
      return null;
    }
    const host = document.createElement("div");
    await act(async () => {
      createRoot(host).render(
        <R.AuthProvider client={dash} onLogin={(c: any) => signedIn.push(c)}>
          <Probe />
        </R.AuthProvider>
      );
    });

    let step: any;
    await act(async () => {
      step = await ctx.login("a@b.co", "pw123456");
    });
    expect(step.mfa_required).toBe(true);
    expect(ctx.mfaRequired).toBe(true);
    expect(ctx.pendingEmail).toBe("a@b.co");
    expect(ctx.isAuthenticated).toBe(false);
    expect(localStorage.getItem("devdash_access_token")).toBeNull();
    expect(localStorage.getItem("devdash_customer")).toBeNull();
    expect(signedIn).toHaveLength(0);

    await act(async () => {
      await ctx.loginWithOTP("a@b.co", "123456");
    });
    expect(calls.find((c) => c.url.endsWith("/auth/verify-otp"))!.body).toEqual({ email: "a@b.co", code: "123456", mfa_token: "step_1" });
    expect(ctx.mfaRequired).toBe(false);
    expect(ctx.isAuthenticated).toBe(true);
    expect(localStorage.getItem("devdash_access_token")).toBe("access_9");
    expect(localStorage.getItem("devdash_refresh_token")).toBe("refresh_9");
    expect(signedIn).toHaveLength(1);
  });

  it("a first sign-in: the code, then a new password finishes it and is stored", async () => {
    const { fetchMock } = recorder((url) => {
      if (url.endsWith("/auth/verify-otp")) return { body: { password_setup_required: true, email: "a@b.co", setup_token: "setup_1" } };
      if (url.endsWith("/auth/set-password")) return { body: { message: "Password set successfully", ...SIGNED_IN } };
      return { body: { message: "Verification code sent to your email", email: "a@b.co" } };
    });
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    await act(async () => {
      await ctx().requestOTP("a@b.co");
      await ctx().loginWithOTP("a@b.co", "123456");
    });
    expect(ctx().passwordSetupRequired).toBe(true);
    expect(ctx().isAuthenticated).toBe(false);
    expect(localStorage.getItem("devdash_access_token")).toBeNull();

    await act(async () => {
      await ctx().setPassword("a-long-password");
    });
    expect(ctx().passwordSetupRequired).toBe(false);
    expect(ctx().isAuthenticated).toBe(true);
    expect(localStorage.getItem("devdash_access_token")).toBe("access_9");
    expect(JSON.parse(localStorage.getItem("devdash_customer")!)).toEqual(CUSTOMER);
  });

  it("an ordinary store signs in in one step, as before", async () => {
    const { fetchMock } = recorder(() => ({ body: SIGNED_IN }));
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    await act(async () => {
      await ctx().login("a@b.co", "pw123456");
    });
    expect(ctx().mfaRequired).toBe(false);
    expect(ctx().isAuthenticated).toBe(true);
    expect(localStorage.getItem("devdash_access_token")).toBe("access_9");
  });

  it("signing out forgets a half-finished sign-in", async () => {
    const { fetchMock } = recorder(() => ({ body: { mfa_required: true, email: "a@b.co", mfa_token: "step_1" } }));
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    await act(async () => {
      await ctx().login("a@b.co", "pw123456");
    });
    expect(ctx().mfaRequired).toBe(true);
    await act(async () => {
      await ctx().logout();
    });
    expect(ctx().mfaRequired).toBe(false);
    expect(ctx().pendingEmail).toBeNull();
  });
});

describe("AuthProvider: an expired access token is refreshed, not a sign-out", () => {
  it("on page load: refresh, retry, keep the customer, store the new token", async () => {
    localStorage.setItem("devdash_access_token", "old");
    localStorage.setItem("devdash_refresh_token", "refresh_1");
    localStorage.setItem("devdash_customer", JSON.stringify(CUSTOMER));
    const { fetchMock, calls } = recorder((url, init) => {
      if (url.endsWith("/auth/refresh")) return { body: { access_token: "fresh", token_type: "Bearer", expires_in: 604800 } };
      const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || "";
      return auth === "Bearer fresh" ? { body: { customer: CUSTOMER } } : EXPIRED;
    });
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    const auth = calls.filter((c) => c.url.includes("/auth/"));
    expect(auth.map((c) => c.url.replace(PAPI, ""))).toEqual(["/api/storefront/auth/me", "/api/storefront/auth/refresh", "/api/storefront/auth/me"]);
    expect(auth[1].body).toEqual({ refresh_token: "refresh_1" });
    expect(ctx().isAuthenticated).toBe(true);
    expect(localStorage.getItem("devdash_access_token")).toBe("fresh");
    expect(localStorage.getItem("devdash_refresh_token")).toBe("refresh_1");
  });

  it("a refused refresh (session over, HIPAA idle) signs out and clears storage", async () => {
    localStorage.setItem("devdash_access_token", "old");
    localStorage.setItem("devdash_refresh_token", "refresh_1");
    localStorage.setItem("devdash_customer", JSON.stringify(CUSTOMER));
    const { fetchMock, calls } = recorder((url) =>
      url.endsWith("/auth/refresh") ? { status: 401, body: { error: "Signed out after inactivity" } } : EXPIRED
    );
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    expect(calls.filter((c) => c.url.includes("/auth/"))).toHaveLength(2);
    expect(ctx().isAuthenticated).toBe(false);
    expect(localStorage.getItem("devdash_access_token")).toBeNull();
    expect(localStorage.getItem("devdash_refresh_token")).toBeNull();
  });

  it("mid-session: updateProfile refreshes once and stores the new token", async () => {
    const { fetchMock, calls } = recorder((url, init) => {
      if (url.endsWith("/auth/login")) return { body: SIGNED_IN };
      if (url.endsWith("/auth/refresh")) return { body: { access_token: "fresh_2", refresh_token: "refresh_10" } };
      const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || "";
      return auth === "Bearer fresh_2" ? { body: { customer: { ...CUSTOMER, first_name: "Ada L" } } } : EXPIRED;
    });
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    await act(async () => {
      await ctx().login("a@b.co", "pw123456");
    });
    await act(async () => {
      await ctx().updateProfile({ first_name: "Ada L" });
    });
    expect(calls.filter((c) => c.url.endsWith("/auth/me")).map((c) => c.method)).toEqual(["PATCH", "PATCH"]);
    expect(ctx().customer.firstName).toBe("Ada L");
    expect(localStorage.getItem("devdash_access_token")).toBe("fresh_2");
    expect(localStorage.getItem("devdash_refresh_token")).toBe("refresh_10");
  });
});

describe("AuthModule refresh", () => {
  it("two calls that meet an expired token share one refresh", async () => {
    let refreshes = 0;
    const { fetchMock } = recorder((url, init) => {
      if (url.endsWith("/auth/refresh")) {
        refreshes += 1;
        return { body: { access_token: "fresh" } };
      }
      const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || "";
      return auth === "Bearer fresh" ? { body: { customer: CUSTOMER, addresses: [] } } : EXPIRED;
    });
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const seen: any[] = [];
    d.auth.onTokensChange((t: any) => seen.push(t));
    d.auth.setToken("old", "refresh_1");
    await Promise.all([d.auth.getProfile(), d.auth.getAddresses()]);
    expect(refreshes).toBe(1);
    expect(d.auth.token).toBe("fresh");
    expect(seen).toEqual([{ accessToken: "fresh", refreshToken: "refresh_1" }]);
  });

  it("no refresh token: the 401 is thrown as it was", async () => {
    const { fetchMock, calls } = recorder(() => EXPIRED);
    const d = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    d.auth.setToken("old");
    await expect(d.auth.getProfile()).rejects.toMatchObject({ status: 401 });
    expect(calls.filter((c) => c.url.includes("/auth/"))).toHaveLength(1);
  });
});

describe("AuthProvider: sign-up consents", () => {
  const CONSENT = { accepted_terms: true, terms_version: "2026-12", acknowledged_privacy_notice: true, privacy_notice_version: "npp-1.0", source: "signup" };
  const CONSENTS = {
    terms: { accepted_at: "2026-12-30T10:00:00Z", terms_version: "2026-12", privacy_version: "", source: "signup" },
    privacy_notice: { acknowledged_at: "2026-12-30T10:00:00Z", version: "npp-1.0" },
    marketing: { accepts: true, consent_at: "2026-12-30T10:00:00Z", source: "signup" },
  };
  const handler = (url: string) => {
    if (url.endsWith("/auth/request-otp")) return { body: { message: "Verification code sent to your email", email: "a@b.co" } };
    if (url.endsWith("/auth/verify-otp")) return { body: { ...SIGNED_IN, customer: { ...CUSTOMER, consents: CONSENTS } } };
    return { body: { customer: CUSTOMER } };
  };

  it("requestOTP and loginWithOTP forward their options", async () => {
    const { fetchMock, calls } = recorder(handler);
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    await act(async () => {
      await ctx().requestOTP("a@b.co", { accepts_marketing: true, captcha_token: "c", ...CONSENT });
      await ctx().loginWithOTP("a@b.co", "123456", CONSENT);
    });
    expect(calls.find((c) => c.url.endsWith("/auth/request-otp"))!.body).toEqual({ email: "a@b.co", accepts_marketing: true, captcha_token: "c", ...CONSENT });
    expect(calls.find((c) => c.url.endsWith("/auth/verify-otp"))!.body).toEqual({ email: "a@b.co", code: "123456", ...CONSENT });
    expect(ctx().isAuthenticated).toBe(true);
    expect(ctx().customer.consents).toEqual(CONSENTS);
  });

  it("without options both send what they always sent", async () => {
    const { fetchMock, calls } = recorder(handler);
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    await act(async () => {
      await ctx().requestOTP("a@b.co");
      await ctx().loginWithOTP("a@b.co", "123456");
    });
    expect(calls.find((c) => c.url.endsWith("/auth/request-otp"))!.body).toEqual({ email: "a@b.co" });
    expect(calls.find((c) => c.url.endsWith("/auth/verify-otp"))!.body).toEqual({ email: "a@b.co", code: "123456" });
  });

  it("a customer without consents in the answer has no consents key", async () => {
    const { fetchMock } = recorder(() => ({ body: SIGNED_IN }));
    const dash = new V2.DashClient({ apiKey: "pk_test_x", fetch: fetchMock });
    const ctx = await mount(dash);
    await act(async () => {
      await ctx().loginWithOTP("a@b.co", "123456");
    });
    expect("consents" in ctx().customer).toBe(false);
  });
});
