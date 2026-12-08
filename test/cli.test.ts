/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * The `dash4devs` CLI: 41 of 44 storefronts run `dash4devs build` as their
 * build script, so its entry, config resolution and scaffold must keep
 * working. Nothing here touches the network.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ROOT } from "./helpers";

const BIN = path.join(ROOT, "dist/cli/bin.js");
const ENV = ["DEVDASH_SECRET_KEY", "DASH4DEVS_API_KEY", "NEXT_PUBLIC_DEVDASH_API_URL", "DASH4DEVS_API_URL", "NEXT_PUBLIC_DASH4DEVS_API_URL", "DASH4DEVS_TARGET", "NEXT_PUBLIC_DASH4DEVS_TARGET"];
const saved: Record<string, string | undefined> = {};
for (const k of ENV) saved[k] = process.env[k];
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  process.chdir(ROOT);
});

async function loadConfigIn(dir: string) {
  process.chdir(dir);
  const mod = await import(pathToFileURL(path.join(ROOT, "dist/cli/config.js")).href + `?t=${Math.random()}`);
  return mod.loadConfig();
}

describe("dash4devs CLI", () => {
  it("bin has a shebang and --help lists the commands and the target switch", () => {
    expect(fs.readFileSync(BIN, "utf8").startsWith("#!/usr/bin/env node")).toBe(true);
    const out = execFileSync(process.execPath, [BIN, "--help"], { env: { ...process.env, NO_COLOR: "1" } }).toString();
    for (const word of ["init", "build", "deploy", "status", "DASH4DEVS_API_URL", "DASH4DEVS_TARGET"]) expect(out).toContain(word);
  });

  it("--help lists the account + project commands", () => {
    const out = execFileSync(process.execPath, [BIN, "--help"], { env: { ...process.env, NO_COLOR: "1" } }).toString();
    for (const word of ["create", "login", "logout", "whoami", "setup"]) expect(out).toContain(word);
  });

  it("login (preview): browser round trip with state check saves credentials; whoami/logout read them", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "d4d-home-"));
    const port = String(40000 + Math.floor(Math.random() * 20000));
    Object.assign(process.env, { DASH4DEVS_HOME: home, DASH4DEVS_LOGIN_PORT: port, DASH4DEVS_NO_BROWSER: "1" });
    delete process.env.DASH4DEVS_CLIENT_ID;
    try {
      const auth = await import(pathToFileURL(path.join(ROOT, "dist/cli/pm/auth.js")).href + `?t=${Math.random()}`);
      expect(auth.PREVIEW).toBe(true);
      const done = auth.login({
        onUrl: async (url: string) => {
          // A forged state is refused, then the real page's form completes the login.
          expect((await fetch(`http://127.0.0.1:${port}/callback?state=nope&code=x`)).status).toBe(400);
          const html = await (await fetch(url)).text();
          const state = html.match(/name="state" value="([^"]+)"/)![1];
          const code = html.match(/name="code" value="([^"]+)"/)![1];
          await fetch(`http://127.0.0.1:${port}/callback?state=${state}&code=${code}&name=Test+Dev&email=dev%40example.com`);
        },
      });
      const creds = await done;
      expect(creds).toMatchObject({ mode: "preview", user: { name: "Test Dev", email: "dev@example.com" } });
      const env = { ...process.env, NO_COLOR: "1", DASH4DEVS_HOME: home };
      expect(execFileSync(process.execPath, [BIN, "whoami"], { env }).toString()).toContain("dev@example.com");
      expect(execFileSync(process.execPath, [BIN, "logout"], { env }).toString()).toContain("Logged out");
      expect(fs.existsSync(path.join(home, "credentials.json"))).toBe(false);
    } finally {
      for (const k of ["DASH4DEVS_HOME", "DASH4DEVS_LOGIN_PORT", "DASH4DEVS_NO_BROWSER"]) delete process.env[k];
    }
  });

  it("create (preview, logged in, no TTY = defaults): scaffolds with the GitHub SDK dep, blank keys and a config", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "d4d-home-"));
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "d4d-cwd-"));
    fs.writeFileSync(path.join(home, "credentials.json"), JSON.stringify({ mode: "preview", user: { name: "T", email: "t@example.com" }, access_token: "preview_x" }));
    const env = { ...process.env, NO_COLOR: "1", DASH4DEVS_HOME: home, DASH4DEVS_NO_ANIM: "1" };
    execFileSync(process.execPath, [BIN, "create", "shop", "--yes", "--no-install", "--no-git"], { env, cwd });
    const root = path.join(cwd, "shop");
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.dependencies.dash4devs).toMatch(/^github:CodeCraft-Studios-LLC\/dashfordevs-sdk#v/);
    const envLocal = fs.readFileSync(path.join(root, ".env.local"), "utf8");
    expect(envLocal).toMatch(/^DEVDASH_SECRET_KEY=$/m);
    expect(envLocal).not.toContain("preview");
    const cfg = JSON.parse(fs.readFileSync(path.join(root, "dash4devs.config.json"), "utf8"));
    expect(cfg).toMatchObject({ site: "shop", dashboard: "ecommerce-standard", database: { region: "us-east-1" },
      auto_update_sdk: true });
  }, 20000);

  it("config: papi only - the old host and other hosts become papi, a local papi is kept", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "d4d-cli-"));
    for (const k of ENV) delete process.env[k];
    process.env.DEVDASH_SECRET_KEY = "sk_test_cli";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await loadConfigIn(dir)).apiUrl).toBe("https://papi.dashfordevs.com");
    process.env.DASH4DEVS_API_URL = "https://custom.example/";
    expect((await loadConfigIn(dir)).apiUrl).toBe("https://papi.dashfordevs.com");
    process.env.NEXT_PUBLIC_DEVDASH_API_URL = "https://api.dashfordevs.com";
    expect((await loadConfigIn(dir)).apiUrl).toBe("https://papi.dashfordevs.com");
    process.env.NEXT_PUBLIC_DEVDASH_API_URL = "http://localhost:8000";
    expect((await loadConfigIn(dir)).apiUrl).toBe("http://localhost:8000");
    warn.mockRestore();
  });

  it("config reads .env.local like v1 and refuses public keys", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "d4d-cli-"));
    for (const k of ENV) delete process.env[k];
    fs.writeFileSync(path.join(dir, ".env.local"), 'DEVDASH_SECRET_KEY="sk_test_file"\nNEXT_PUBLIC_DASH4DEVS_TARGET=papi\n');
    const cfg = await loadConfigIn(dir);
    expect(cfg.apiKey).toBe("sk_test_file");
    expect(cfg.apiUrl).toBe("https://papi.dashfordevs.com");
    fs.writeFileSync(path.join(dir, ".env.local"), "DEVDASH_SECRET_KEY=pk_test_nope\n");
    await expect(loadConfigIn(dir)).rejects.toThrow(/sk_/);
  });

  it("init scaffold depends on the published package and lets the env choose the host", async () => {
    const { buildFiles } = await import(pathToFileURL(path.join(ROOT, "dist/cli/templates.js")).href);
    const { SDK_VERSION } = await import(pathToFileURL(path.join(ROOT, "dist/version.js")).href);
    const files = buildFiles({ name: "Demo", url: "https://demo.example", apiUrl: "https://api.dashfordevs.com", publicKey: "", secretKey: "" });
    const pkg = JSON.parse(files.find((f: any) => f.path === "package.json").content);
    expect(pkg.dependencies.dash4devs).toBe(`^${SDK_VERSION}`);
    const lib = files.find((f: any) => f.path === "lib/dash.ts").content;
    expect(lib).toContain("NEXT_PUBLIC_DASH4DEVS_TARGET");
    expect(lib).not.toMatch(/sk_(live|test)_/);
  });
});
