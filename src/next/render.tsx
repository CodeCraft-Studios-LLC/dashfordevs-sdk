/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Turns Tag Manager nodes into React elements. Only the six node types of the contract are rendered
 * (meta, link, script src, inline script, style, noscript img); anything else, or anything that fails a
 * check here, is dropped. Server-safe: no next import, no browser API.
 */

import { createElement, type ReactElement } from "react";
import type { TagAttrs, TagNode } from "../services/tagmanager.js";

export type TagRegion = "head" | "body";

/** HTML attribute names React spells differently. */
const REACT_ATTR: Record<string, string> = {
  "http-equiv": "httpEquiv",
  charset: "charSet",
  crossorigin: "crossOrigin",
  hreflang: "hrefLang",
  referrerpolicy: "referrerPolicy",
  fetchpriority: "fetchPriority",
  imagesrcset: "imageSrcSet",
  imagesizes: "imageSizes",
  itemprop: "itemProp",
  nomodule: "noModule",
  class: "className",
};

const BOOLEAN_ATTR = new Set(["async", "defer", "nomodule"]);
const SCRIPT_ATTRS = new Set(["async", "defer", "type", "id", "crossorigin", "integrity", "referrerpolicy", "nomodule"]);
const URL_ATTRS = new Set(["href", "src", "imagesrcset"]);

function safeUrl(value: string): boolean {
  const v = value.trim().toLowerCase();
  return !(v.startsWith("javascript:") || v.startsWith("data:text/html") || v.startsWith("vbscript:"));
}

/**
 * Attribute map -> React props. Event handlers, `style`, `nonce` (ours to set) and odd names are dropped;
 * `allow` limits a script's attributes to the contract's list (plus data-*).
 */
export function reactAttrs(attrs: TagAttrs | undefined, allow?: Set<string>): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  if (!attrs || typeof attrs !== "object") return out;
  for (const [rawName, rawValue] of Object.entries(attrs)) {
    const name = String(rawName).toLowerCase();
    if (!/^[a-z][a-z0-9:._-]*$/.test(name)) continue;
    if (name.startsWith("on") || name === "style" || name === "nonce" || (allow && name === "src")) continue;
    if (name === "dangerouslysetinnerhtml" || name === "children" || name === "key" || name === "ref") continue;
    if (allow && !allow.has(name) && !name.startsWith("data-")) continue;
    if (rawValue === false || rawValue === null || rawValue === undefined) continue;
    let value: string | boolean = rawValue;
    if (BOOLEAN_ATTR.has(name)) value = rawValue === true || rawValue === "" || String(rawValue).toLowerCase() === name || rawValue === "true";
    else if (typeof value !== "string") value = value === true ? "" : String(value);
    if (typeof value === "string" && URL_ATTRS.has(name) && !safeUrl(value)) continue;
    if (value === false) continue;
    out[REACT_ATTR[name] || name] = value;
  }
  return out;
}

const isHttps = (src: unknown): src is string => typeof src === "string" && /^https:\/\/[^\s"'<>]+$/i.test(src.trim());

/** A `<noscript>` body the contract allows: one or more `<img>` tags, nothing else. */
export function safeNoscriptHtml(html: unknown): string | null {
  if (typeof html !== "string" || !html.trim()) return null;
  const imgs = html.match(/<img\b[^<>]*>/gi);
  if (!imgs || html.replace(/<img\b[^<>]*>/gi, "").trim() !== "") return null;
  for (const img of imgs) {
    if (/\son[a-z]+\s*=/i.test(img) || /javascript:/i.test(img)) return null;
    const src = img.match(/\ssrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const url = src ? src[2] ?? src[3] ?? src[4] ?? "" : "";
    if (!isHttps(url)) return null;
  }
  return imgs.join("");
}

/** True for nodes that load through next/script (after hydration or when idle). */
export function isDeferredNode(node: TagNode): boolean {
  return node?.t === "script" && (node.load === "after_interactive" || node.load === "lazy") && !node.inert;
}

const closesScript = (body: string) => /<\/script/i.test(body);
const closesStyle = (body: string) => /<\/style/i.test(body);

/**
 * One node -> one element, or null when the node is not allowed here. `key` must be unique in the list.
 * Deferred nodes (after_interactive / lazy) are not rendered here: see `isDeferredNode`.
 */
export function renderTagNode(node: TagNode, region: TagRegion, key: string, nonce?: string): ReactElement | null {
  if (!node || typeof node !== "object") return null;
  const n: any = node;
  const tagData = typeof n.tag === "string" && n.tag ? { "data-dash-tag": n.tag } : {};
  switch (n.t) {
    case "meta": {
      if (region !== "head") return null;
      const props = reactAttrs(n.attrs);
      if (String(props.httpEquiv || "").toLowerCase() === "refresh") return null;
      if (!Object.keys(props).length) return null;
      return createElement("meta", { key, ...props });
    }
    case "link": {
      if (region !== "head") return null;
      const props = reactAttrs(n.attrs);
      if (typeof props.href !== "string" || !props.rel) return null;
      return createElement("link", { key, ...props });
    }
    case "style": {
      if (typeof n.inline !== "string" || closesStyle(n.inline)) return null;
      return createElement("style", { key, nonce, ...tagData, dangerouslySetInnerHTML: { __html: n.inline } });
    }
    case "noscript": {
      if (region !== "body" || n.inert) return null;
      const html = safeNoscriptHtml(n.html);
      if (!html) return null;
      return createElement("noscript", { key, ...tagData, dangerouslySetInnerHTML: { __html: html } });
    }
    case "script": {
      if (isDeferredNode(node)) return null;
      const props: Record<string, any> = { key, nonce, ...reactAttrs(n.attrs, SCRIPT_ATTRS), ...tagData };
      if (n.load === "async") props.async = true;
      if (n.load === "defer") props.defer = true;
      if (n.inert) {
        // Held for consent: the SDK's loader (phase 2) swaps the type back when it is granted.
        props.type = "text/plain";
        props["data-dash-consent"] = typeof n.consent === "string" ? n.consent : n.category || "";
        delete props.async;
        delete props.defer;
      }
      if (typeof n.src === "string") {
        if (!isHttps(n.src)) return null;
        if (n.inert) props["data-dash-src"] = n.src.trim();
        else props.src = n.src.trim();
        return createElement("script", props);
      }
      if (typeof n.inline === "string") {
        if (closesScript(n.inline)) return null;
        delete props.async;
        delete props.defer;
        return createElement("script", { ...props, dangerouslySetInnerHTML: { __html: n.inline } });
      }
      return null;
    }
    default:
      return null;
  }
}

/** Every renderable node of a list, in the server's order. */
export function renderTagNodes(nodes: TagNode[], region: TagRegion, nonce?: string, prefix = "dash-tag"): ReactElement[] {
  const out: ReactElement[] = [];
  (Array.isArray(nodes) ? nodes : []).forEach((node, i) => {
    const el = renderTagNode(node, region, `${prefix}-${i}`, nonce);
    if (el) out.push(el);
  });
  return out;
}
