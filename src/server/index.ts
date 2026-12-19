/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * dash4devs/server: the secret-key client for server code (route handlers, server actions, a Django or
 * Node backend's sync jobs). Bundlers building for a browser resolve this entry to ./browser.js, which
 * refuses to load, so the secret-key path can never ship in a client bundle by accident.
 */

/**
 *   // app/api/contact/route.ts, a server action, a cron job
 *   import { createServerClient } from "dash4devs/server";
 *   const dash = createServerClient(); // reads DFD_SECRET_KEY (or DEVDASH_SECRET_KEY)
 *   await dash.admin!.listContactForms();
 *   await dash.automations.emit("client.created", { client_id: "cli_1" }, { idempotencyKey: "client-cli_1" });
 *
 * Use the main entry (`dash4devs`) with the PUBLIC key (pk_) in the browser.
 */

import { DashClient } from "../client.js";
import { readEnv } from "../core/env.js";
import { isSecretKey } from "../security/index.js";
import type { DashClientOptions } from "../types.js";
import { AutomationsModule } from "./automations.js";

export { DashClient };
export { assertServerOnlyKey, isSecretKey, maskKey, verifyTurnstile } from "../security/index.js";
export { AutomationsModule, verifyAutomationCall, verifyAutomationSignature } from "./automations.js";
export type {
  AutomationCall,
  DashboardManifest,
  DeclaredItem,
  EmitOptions,
  EmitResult,
  VerifyOptions,
} from "./automations.js";

/** The secret-key client, with `automations` (a client dashboard's events and manifest, DFD31). */
export type ServerDashClient = DashClient & { automations: AutomationsModule };

/** The environment names the secret key is read from, in order. */
export const SECRET_KEY_ENV = ["DFD_SECRET_KEY", "DEVDASH_SECRET_KEY", "DASH4DEVS_SECRET_KEY"] as const;

function inBrowser(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/**
 * A DashClient with the organization's SECRET key, for server code only. The key is `options.apiKey`, else the
 * first of DFD_SECRET_KEY, DEVDASH_SECRET_KEY, DASH4DEVS_SECRET_KEY that is set. Throws in a browser, without
 * a key, or with a public (pk_) key.
 */
export function createServerClient(options: Partial<DashClientOptions> = {}): ServerDashClient {
  if (inBrowser()) {
    throw new Error(
      "dash4devs/server: this is server-only code and it ran in a browser. Build the secret-key client in a " +
        "route handler, server action or backend, and use the PUBLIC key (pk_) from the main entry in the browser."
    );
  }
  let apiKey = typeof options.apiKey === "string" ? options.apiKey.trim() : "";
  if (!apiKey) {
    for (const name of SECRET_KEY_ENV) {
      const value = readEnv(name);
      if (value) {
        apiKey = value;
        break;
      }
    }
  }
  if (!apiKey) {
    throw new Error(`dash4devs/server: no secret key. Set ${SECRET_KEY_ENV.join(" or ")}, or pass { apiKey }.`);
  }
  if (!isSecretKey(apiKey)) {
    throw new Error("dash4devs/server takes the organization's SECRET key (sk_...). Use the main entry with a pk_ key.");
  }
  const client = new DashClient({ ...options, apiKey, consoleWarning: false } as DashClientOptions);
  return Object.assign(client, { automations: new AutomationsModule(client) });
}

export default createServerClient;
