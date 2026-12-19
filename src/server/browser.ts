/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * What a browser bundle gets for dash4devs/server (the "browser" export condition): nothing that works.
 * Loading it throws, so a client component that imports the secret-key client fails at once and loudly
 * instead of shipping the secret-key path, or a key read from the environment, to visitors.
 */

const MESSAGE =
  "dash4devs/server was bundled for a browser. It is server-only: import it from route handlers, server " +
  "actions and backends, and use `dash4devs` with the PUBLIC key (pk_) in client components.";

function refuse(): never {
  throw new Error(MESSAGE);
}

export const SECRET_KEY_ENV = ["DFD_SECRET_KEY", "DEVDASH_SECRET_KEY", "DASH4DEVS_SECRET_KEY"] as const;
export const DashClient = refuse as unknown as new (...args: unknown[]) => never;
export const createServerClient = refuse;
export const assertServerOnlyKey = refuse;
export const isSecretKey = refuse;
export const maskKey = refuse;
export const verifyTurnstile = refuse;
export const AutomationsModule = refuse as unknown as new (...args: unknown[]) => never;
export const verifyAutomationCall = refuse;
export const verifyAutomationSignature = refuse;
export default refuse;

refuse();
