/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

// @vitest-environment jsdom
/** A Turnstile secret, like an sk_ key, never runs in a browser. */
import { beforeAll, describe, expect, it } from "vitest";
import { loadV2 } from "./helpers";

let V2: any;
beforeAll(async () => {
  V2 = await loadV2();
  (window as any).__dash4devsConsoleWarned = true;
});

describe("turnstileSecret never runs in a browser", () => {
  it("the constructor refuses it", () => {
    expect(() => new V2.DashClient({ apiKey: "pk_test_x", turnstileSecret: "0x_secret" })).toThrow(/turnstileSecret is a SECRET/);
  });
});
