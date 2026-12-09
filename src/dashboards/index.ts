/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Sign-in for a generated dashboard (dash4devs/dashboards)
 *
 *   import { createDashboardAuth, EnterScreen } from "dash4devs/dashboards";
 */

export { createDashboardAuth } from "./auth.js";
export type { DashboardAuth, DashboardAuthConfig, DashSession } from "./auth.js";
export { EnterScreen } from "./EnterScreen.js";
export type { EnterScreenProps } from "./EnterScreen.js";
export { safeLocalPath } from "./safe-path.js";
