/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The screen a dashboard shows while it hands the visitor to sign-in.
 */

"use client";

import { useEffect } from "react";

import { safeLocalPath } from "./safe-path.js";

export type EnterScreenProps = {
  name: string;
  logoUrl?: string;
  next?: string;
  /**
   * The error code accounts sent back to the sign-in callback. When set the screen does not start
   * sign-in by itself (that would loop while accounts keeps refusing); it offers Try Again instead.
   */
  error?: string;
  /**
   * The dashboard's base path when it shares a host (`/asiro`, the same as Next's `basePath`): sign-in starts
   * at `<basePath>/api/auth/login`. Omit at a host's root.
   */
  basePath?: string;
};

/** "/asiro" from "/asiro/"; "" for the root or anything that is not a plain path. */
function cleanBase(value: string | undefined): string {
  const path = (value || "").trim().replace(/\/+$/, "");
  if (!path) return "";
  return /^(\/[A-Za-z0-9._~-]+)+$/.test(path) && !path.split("/").some((p) => p === "." || p === "..") ? path : "";
}

export function EnterScreen({ name, logoUrl, next, error, basePath }: EnterScreenProps) {
  const target = `${cleanBase(basePath)}/api/auth/login?next=${encodeURIComponent(safeLocalPath(next))}`;
  const failed = Boolean(error);

  useEffect(() => {
    if (!failed) window.location.replace(target);
  }, [target, failed]);

  return (
    <div
      role={failed ? "alert" : "status"}
      aria-live="polite"
      style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}
    >
      {logoUrl ? <img src={logoUrl} alt={name} style={{ maxHeight: 64, maxWidth: 240 }} /> : null}
      <h1 style={{ fontSize: 20, margin: 0 }}>{name}</h1>
      {failed ? (
        <>
          <p style={{ margin: 0 }}>Sign-in didn&apos;t work.</p>
          <button
            type="button"
            onClick={() => window.location.assign(target)}
            style={{
              border: "none",
              borderRadius: 14,
              padding: "10px 18px",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
              background: "#111827",
              color: "#ffffff",
            }}
          >
            Try Again
          </button>
        </>
      ) : (
        <>
          <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
            <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
              <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite" />
            </path>
          </svg>
          <p style={{ margin: 0 }}>{`Entering ${name}…`}</p>
        </>
      )}
    </div>
  );
}

export default EnterScreen;
