/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * `dash4devs status` — show the active deploy of this site.
 */

import chalk from "chalk";
import { loadConfig } from "../config.js";
import { createApi } from "../api.js";
import { printBanner, step, warn } from "../ui.js";

export async function run() {
  printBanner();
  const cfg = loadConfig();
  const api = createApi(cfg);

  // papi answers {asset_prefix, active_deploy}: this website's when the build names one, else the organization's.
  const res = await api.status();
  if (cfg.website) step("Website", chalk.dim(cfg.website));
  if (!res.active_deploy) {
    warn(`No active deployment for this ${cfg.website ? "website" : "organization"} yet`);
    return;
  }
  step("Active deployment");
  console.log(
    `     ${chalk.dim("deploy")}  ${res.active_deploy}\n` +
    `     ${chalk.dim("prefix")}  ${res.asset_prefix}`
  );
}
