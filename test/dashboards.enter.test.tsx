/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tests for the dashboards Enter screen in a browser: it starts sign-in by itself, except after a
 * sign-in error, when it stops and offers Try Again (otherwise a refusing provider loops forever).
 */

// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EnterScreen } from "../src/dashboards/index";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function fakeLocation() {
  const location = { replace: vi.fn(), assign: vi.fn() };
  vi.stubGlobal("location", location);
  return location;
}

async function render(el: React.ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(el);
  });
  return { host, root };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("EnterScreen in the browser", () => {
  it("starts sign-in by itself when there is no error", async () => {
    const location = fakeLocation();
    const { host, root } = await render(<EnterScreen name="Acme" next="/reports" />);
    expect(location.replace).toHaveBeenCalledWith("/api/auth/login?next=%2Freports");
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toContain("Entering Acme");
    act(() => root.unmount());
  });

  it("under a base path it starts sign-in there (several dashboards on one host)", async () => {
    const location = fakeLocation();
    const { root } = await render(<EnterScreen name="Asiro" next="/reports" basePath="/asiro/" />);
    expect(location.replace).toHaveBeenCalledWith("/asiro/api/auth/login?next=%2Freports");
    act(() => root.unmount());
  });

  it("ignores a base path that is not a plain path", async () => {
    const location = fakeLocation();
    const { root } = await render(<EnterScreen name="Acme" next="/" basePath="//evil.example" />);
    expect(location.replace).toHaveBeenCalledWith("/api/auth/login?next=%2F");
    act(() => root.unmount());
  });

  it("with an error it does not redirect; it says so and Try Again goes to the login URL", async () => {
    const location = fakeLocation();
    const { host, root } = await render(<EnterScreen name="Acme" next="/reports" error="access_denied" />);
    expect(location.replace).not.toHaveBeenCalled();
    expect(location.assign).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Sign-in didn't work.");
    expect(host.textContent).not.toContain("Entering Acme");
    const button = host.querySelector("button")!;
    expect(button.textContent).toBe("Try Again");
    await act(async () => {
      button.click();
    });
    expect(location.assign).toHaveBeenCalledWith("/api/auth/login?next=%2Freports");
    expect(location.replace).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
