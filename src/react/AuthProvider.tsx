/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

"use client";

/**
 * AuthProvider / useAuth - OTP and password sign-in state for React.
 *
 * Tokens are kept in localStorage under the same keys as v1
 * (devdash_access_token, devdash_refresh_token, devdash_customer) so a store
 * upgrading keeps its signed-in customers signed in.
 *
 * A second sign-in step, when the server asks for one (an organization with
 * HIPAA on, or a customer who turned two-factor on; never otherwise):
 *
 *   await login(email, password)      // mfaRequired: true, a code was emailed
 *   await loginWithOTP(email, code)   // signed in
 *
 *   await loginWithOTP(email, code)   // passwordSetupRequired: true (no password yet)
 *   await setPassword(password)       // signed in
 *
 * Nothing is stored until the last step. An expired access token is refreshed
 * with the refresh token (on load and mid-session) and the new one is stored;
 * a refused refresh signs the customer out.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { DashClient } from "../client.js";
import type { CustomerConsents, RequestOTPOptions, SignupConsent } from "../types.js";
import { HipaaIdleGuard } from "./HipaaIdleGuard.js";

export interface Customer {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  emailVerified: boolean;
  hasPassword?: boolean;
  metadata?: Record<string, any>;
  /** What the customer agreed to and when, as the API answers it (absent on older API responses). */
  consents?: CustomerConsents;
}

export interface AuthContextType {
  customer: Customer | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<any>;
  /**
   * Declared by v1's types but never implemented. There is no password
   * sign-up endpoint: customers are created by OTP sign-in or checkout.
   * Rejects with guidance (v1 threw "register is not a function").
   */
  register: (email: string, password: string, additionalData?: Record<string, any>) => Promise<any>;
  /** `options`: `accepts_marketing`, `captcha_token` and the sign-up consents, as `dash.auth.requestOTP`. */
  requestOTP: (email: string, options?: RequestOTPOptions) => Promise<any>;
  /** `consent`: the same sign-up consents given to `requestOTP`, as `dash.auth.verifyOTP`. */
  loginWithOTP: (email: string, code: string, consent?: SignupConsent) => Promise<any>;
  /**
   * Set a password for the signed-in customer, or finish a first sign-in
   * after `passwordSetupRequired` (present at runtime; optional in the type
   * for v1 compatibility).
   */
  setPassword?: (password: string) => Promise<any>;
  /** The password was right; the code emailed to `pendingEmail` is next (`loginWithOTP`). */
  mfaRequired?: boolean;
  /** The code was right and the account has no password yet; `setPassword` finishes the sign-in. */
  passwordSetupRequired?: boolean;
  /** The email of a sign-in waiting for its second step, else null. */
  pendingEmail?: string | null;
  logout: () => Promise<void>;
  updateProfile: (data: Partial<Customer> | Record<string, any>) => Promise<any>;
  refreshProfile: () => Promise<void>;
}

export interface AuthProviderProps {
  children: React.ReactNode;
  client: DashClient;
  initialCustomer?: Record<string, any> | null;
  accessTokenKey?: string;
  refreshTokenKey?: string;
  /** v1's declared name for the access-token storage key (alias of accessTokenKey). */
  tokenKey?: string;
  customerKey?: string;
  onLogin?: (customer: Customer) => void;
  onLogout?: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const ACCESS_TOKEN_KEY = "devdash_access_token";
const REFRESH_TOKEN_KEY = "devdash_refresh_token";
const CUSTOMER_KEY = "devdash_customer";

function transformCustomer(data: any): Customer | null {
  if (!data) return null;
  const customer: Customer = {
    id: data.id,
    email: data.email,
    firstName: data.first_name || "",
    lastName: data.last_name || "",
    phone: data.phone || "",
    emailVerified: data.email_verified || false,
    hasPassword: data.has_password || false,
    metadata: data.metadata || {},
  };
  if (data.consents) customer.consents = data.consents;
  return customer;
}

function ls(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function AuthProvider({
  children,
  client,
  initialCustomer = null,
  accessTokenKey,
  tokenKey,
  refreshTokenKey = REFRESH_TOKEN_KEY,
  customerKey = CUSTOMER_KEY,
  onLogin,
  onLogout,
}: AuthProviderProps): React.JSX.Element {
  const accessKey = accessTokenKey || tokenKey || ACCESS_TOKEN_KEY;
  const [customer, setCustomer] = useState<Customer | null>(initialCustomer ? transformCustomer(initialCustomer) : null);
  const [isLoading, setIsLoading] = useState(!initialCustomer);
  const [pending, setPending] = useState<{ step: "mfa" | "password_setup"; email: string } | null>(null);

  // The SDK refreshed an expired access token by itself: keep storage current.
  useEffect(() => {
    if (typeof client.auth.onTokensChange !== "function") return undefined;
    return client.auth.onTokensChange(({ accessToken, refreshToken }) => {
      const store = ls();
      if (!store || !accessToken) return;
      store.setItem(accessKey, accessToken);
      if (refreshToken) store.setItem(refreshTokenKey, refreshToken);
    });
  }, [client, accessKey, refreshTokenKey]);

  useEffect(() => {
    if (typeof window === "undefined") {
      setIsLoading(false);
      return;
    }
    if (initialCustomer) {
      setIsLoading(false);
      return;
    }

    const loadAuth = async () => {
      const store = ls();
      const token = store?.getItem(accessKey);
      const refreshToken = store?.getItem(refreshTokenKey);
      const savedCustomer = store?.getItem(customerKey);

      if ((token || refreshToken) && savedCustomer) {
        try {
          client.auth.setToken(token || null, refreshToken);
          // No access token kept, only the refresh token: get a new one first.
          if (!token) await client.auth.refreshAccessToken();
          const response = await client.auth.getProfile();
          setCustomer(transformCustomer(response.customer));
          store?.setItem(customerKey, JSON.stringify(response.customer));
        } catch {
          store?.removeItem(accessKey);
          store?.removeItem(refreshTokenKey);
          store?.removeItem(customerKey);
          client.auth.setToken(null);
        }
      }
      setIsLoading(false);
    };

    loadAuth();
  }, [client, accessKey, refreshTokenKey, customerKey, initialCustomer]);

  const saveAuth = useCallback(
    (accessToken: string, refreshToken: string | undefined, customerData: unknown) => {
      const store = ls();
      if (!store) return;
      store.setItem(accessKey, accessToken);
      if (refreshToken) store.setItem(refreshTokenKey, refreshToken);
      store.setItem(customerKey, JSON.stringify(customerData));
    },
    [accessKey, refreshTokenKey, customerKey]
  );

  const clearAuth = useCallback(() => {
    const store = ls();
    if (!store) return;
    store.removeItem(accessKey);
    store.removeItem(refreshTokenKey);
    store.removeItem(customerKey);
  }, [accessKey, refreshTokenKey, customerKey]);

  const requestOTP = useCallback(
    async (email: string, options?: RequestOTPOptions) =>
      options ? client.auth.requestOTP(email, options) : client.auth.requestOTP(email),
    [client]
  );

  /** A completed sign-in: tokens and customer stored, state set, onLogin told. */
  const signedIn = useCallback(
    (response: any) => {
      setPending(null);
      const transformed = transformCustomer(response.customer);
      setCustomer(transformed);
      saveAuth(response.access_token, response.refresh_token, response.customer);
      if (onLogin && transformed) onLogin(transformed);
    },
    [saveAuth, onLogin]
  );

  const loginWithOTP = useCallback(
    async (email: string, code: string, consent?: SignupConsent) => {
      setIsLoading(true);
      try {
        const response: any = consent
          ? await client.auth.verifyOTP(email, code, consent)
          : await client.auth.verifyOTP({ email, code });
        if (response && response.password_setup_required) {
          setPending({ step: "password_setup", email: response.email || email });
        } else if (response && response.access_token) {
          signedIn(response);
        }
        return response;
      } finally {
        setIsLoading(false);
      }
    },
    [client, signedIn]
  );

  const login = useCallback(
    async (email: string, password: string) => {
      setIsLoading(true);
      try {
        const response: any = await client.auth.login({ email, password });
        if (response && response.mfa_required) {
          setPending({ step: "mfa", email: response.email || email });
        } else if (response && response.access_token) {
          signedIn(response);
        }
        return response;
      } finally {
        setIsLoading(false);
      }
    },
    [client, signedIn]
  );

  const register = useCallback(async () => {
    throw new Error(
      "useAuth().register is not available: DashForDevs creates customers through OTP sign-in " +
        "(requestOTP + loginWithOTP) or checkout. Call setPassword() afterwards to add a password."
    );
  }, []);

  const setPassword = useCallback(
    async (password: string) => {
      const response: any = await client.auth.setPassword(password);
      if (response && response.access_token) {
        // The last step of a first sign-in (passwordSetupRequired).
        signedIn(response);
      } else if (response && response.customer) {
        setCustomer(transformCustomer(response.customer));
        ls()?.setItem(customerKey, JSON.stringify(response.customer));
      }
      return response;
    },
    [client, signedIn, customerKey]
  );

  const logout = useCallback(async () => {
    setIsLoading(true);
    try {
      await client.auth.logout();
    } catch {
      // ignore
    } finally {
      setCustomer(null);
      setPending(null);
      clearAuth();
      setIsLoading(false);
      if (onLogout) onLogout();
    }
  }, [client, clearAuth, onLogout]);

  const updateProfile = useCallback(
    async (data: Record<string, any>) => {
      setIsLoading(true);
      try {
        const response = await client.auth.updateProfile(data);
        setCustomer(transformCustomer(response.customer));
        ls()?.setItem(customerKey, JSON.stringify(response.customer));
        return response;
      } finally {
        setIsLoading(false);
      }
    },
    [client, customerKey]
  );

  const refreshProfile = useCallback(async () => {
    if (!client.auth.token) return;
    setIsLoading(true);
    try {
      const response = await client.auth.getProfile();
      setCustomer(transformCustomer(response.customer));
      ls()?.setItem(customerKey, JSON.stringify(response.customer));
    } catch (error: any) {
      // The session is over (the refresh was refused too): signed out.
      if (error && error.status === 401) {
        client.auth.clearTokens();
        setCustomer(null);
        clearAuth();
        if (onLogout) onLogout();
      }
      throw error;
    } finally {
      setIsLoading(false);
    }
  }, [client, customerKey, clearAuth, onLogout]);

  const isAuthenticated = !!customer;

  const value = useMemo<AuthContextType>(
    () => ({
      customer,
      isLoading,
      isAuthenticated,
      requestOTP,
      loginWithOTP,
      login,
      register,
      setPassword,
      logout,
      updateProfile,
      refreshProfile,
      mfaRequired: pending?.step === "mfa",
      passwordSetupRequired: pending?.step === "password_setup",
      pendingEmail: pending ? pending.email : null,
    }),
    [customer, isLoading, isAuthenticated, requestOTP, loginWithOTP, login, register, setPassword, logout, updateProfile, refreshProfile, pending]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {/* HIPAA organizations only (asked of papi once): sign out after inactivity. */}
      <HipaaIdleGuard client={client} signedIn={Boolean(customer)} onSignOut={logout} />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export default AuthProvider;
