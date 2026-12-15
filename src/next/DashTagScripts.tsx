"use client";
/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Client-only loading of "after interactive" or "lazy" scripts through next/script. Kept for sites that
 * render nodes themselves with renderTagNodes. DashHeadTags and DashBodyTags no longer use it (since 0.4.2):
 * next/script puts nothing in the server HTML for these strategies, so they render the scripts server-side
 * instead (renderTagNodesSSR).
 */

import { createElement, Fragment, type ReactElement } from "react";
import Script from "next/script";
import type { TagNode } from "../services/tagmanager.js";
import { isDeferredNode, reactAttrs } from "./render.js";

export interface DashTagScriptsProps {
  /** Nodes from a Tag Manager payload; only after_interactive / lazy scripts are used. */
  nodes: TagNode[];
  nonce?: string;
}

const SCRIPT_ATTRS = new Set(["type", "id", "crossorigin", "integrity", "referrerpolicy"]);
const isHttps = (src: unknown): src is string => typeof src === "string" && /^https:\/\/[^\s"'<>]+$/i.test(src.trim());

export function DashTagScripts({ nodes, nonce }: DashTagScriptsProps): ReactElement | null {
  const list = (Array.isArray(nodes) ? nodes : []).filter(isDeferredNode);
  if (!list.length) return null;
  const seen = new Set<string>();
  const children: ReactElement[] = [];
  list.forEach((node, i) => {
    const n: any = node;
    const strategy = n.load === "lazy" ? "lazyOnload" : "afterInteractive";
    const attrs = reactAttrs(n.attrs, SCRIPT_ATTRS);
    const id = (typeof attrs.id === "string" && attrs.id) || (n.tag ? `dash-${n.tag}-${i}` : `dash-tag-${i}`);
    if (seen.has(id)) return;
    seen.add(id);
    const props: Record<string, unknown> = { ...attrs, key: id, id, strategy, nonce };
    if (typeof n.tag === "string") props["data-dash-tag"] = n.tag;
    if (typeof n.src === "string") {
      if (!isHttps(n.src)) return;
      props.src = n.src.trim();
    } else if (typeof n.inline === "string") {
      props.dangerouslySetInnerHTML = { __html: n.inline };
    } else {
      return;
    }
    children.push(createElement(Script, props));
  });
  return children.length ? createElement(Fragment, null, ...children) : null;
}

export default DashTagScripts;
