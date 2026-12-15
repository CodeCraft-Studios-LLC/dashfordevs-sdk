/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

// Minimal stand-in for next/script: renders a <script> carrying the strategy, so tests can see what loads how.
import { createElement } from "react";

export default function Script({ strategy, ...props }: Record<string, any>) {
  return createElement("script", { ...props, "data-strategy": strategy });
}
