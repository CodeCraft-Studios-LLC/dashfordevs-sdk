/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Thin fetch wrapper for papi.dashfordevs.com.
 *
 * Every request is authenticated with the X-API-Key header. Errors surface as
 * Error("<status>: <message>") so the calling command can decide how to
 * present them.
 *
 * `website` (config.js) goes on every asset CDN call: papi keeps each website's
 * files and active deploy apart. Without one the calls are what they always were.
 */

export function createApi({ apiUrl, apiKey, website = "" }) {
  const cdn = (name) => `/api/v1/cdn/${name}${website ? `?website=${encodeURIComponent(website)}` : ""}`;

  async function request(method, path, body) {
    const res = await fetch(`${apiUrl}${path}`, {
      method,
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
        "User-Agent": "dash4devs-cli",
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    let json = null;
    try { json = await res.json(); } catch { /* non-JSON ok */ }

    if (!res.ok) {
      const msg = (json && (json.message || json.error)) || res.statusText;
      const err = new Error(`${res.status}: ${msg}`);
      err.status = res.status;
      err.body = json;
      throw err;
    }
    return json;
  }

  return {
    manifest: (payload) => request("POST", cdn("manifest"), payload),
    confirmUpload: (sha256) => request("POST", cdn("uploaded"), { sha256 }),
    activate: (deploy_id) => request("POST", cdn("activate"), { deploy_id }),
    purge: (paths) => request("POST", cdn("purge"), { paths }),
    status: () => request("GET", cdn("status")),
    generateImageVariants: () => request("POST", "/api/storefront/admin/media/generate-variants"),
    videoPrepare: (key, heights) =>
      request("POST", "/api/storefront/admin/media/video-prepare", { key, heights }),
    videoComplete: (payload) =>
      request("POST", "/api/storefront/admin/media/video-complete", payload),
  };
}
