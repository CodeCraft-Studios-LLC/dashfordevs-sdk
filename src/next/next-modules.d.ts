/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Just enough of Next.js' module types to compile dash4devs/next without installing next (an optional
 * peer dependency). The site's own next package provides the real modules at runtime; no public
 * declaration of dash4devs/next refers to these.
 */

declare module "next/script" {
  import type { ComponentType } from "react";
  const Script: ComponentType<Record<string, unknown>>;
  export default Script;
}

declare module "next/cache" {
  export function revalidateTag(tag: string, profile?: unknown): void;
}
