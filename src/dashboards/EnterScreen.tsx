/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The screen a dashboard shows while it hands the visitor to sign-in.
 */

"use client";

import { useEffect } from "react";

import { safeLocalPath } from "./safe-path.js";

export type EnterScreenProps = { name: string; logoUrl?: string; next?: string };

export function EnterScreen({ name, logoUrl, next }: EnterScreenProps) {
  const target = `/api/auth/login?next=${encodeURIComponent(safeLocalPath(next))}`;

  useEffect(() => {
    window.location.replace(target);
  }, [target]);

  return (
    <div
      role="status"
      aria-live="polite"
      style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}
    >
      {logoUrl ? <img src={logoUrl} alt={name} style={{ maxHeight: 64, maxWidth: 240 }} /> : null}
      <h1 style={{ fontSize: 20, margin: 0 }}>{name}</h1>
      <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
        <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
          <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite" />
        </path>
      </svg>
      <p style={{ margin: 0 }}>{`Entering ${name}…`}</p>
    </div>
  );
}

export default EnterScreen;
