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

/** Every renderable node of a list, in the server's order. Deferred scripts are left out (see `renderTagNodesSSR`). */
export function renderTagNodes(nodes: TagNode[], region: TagRegion, nonce?: string, prefix = "dash-tag"): ReactElement[] {
  const out: ReactElement[] = [];
  (Array.isArray(nodes) ? nodes : []).forEach((node, i) => {
    const el = renderTagNode(node, region, `${prefix}-${i}`, nonce);
    if (el) out.push(el);
  });
  return out;
}

// -----------------------------------------------------------------------------
// Deferred scripts ("after the page is interactive" / "when the browser is idle"), server-side
// -----------------------------------------------------------------------------

/**
 * The loader that runs deferred scripts. It is in the server HTML once per page (it guards itself), waits for
 * the document to be parsed (after_interactive) or for `load` plus an idle moment (lazy), and turns every held
 * `<script type="text/plain" data-dash-load>` into a real `<script>` made with createElement: scripts set
 * through innerHTML never run, created ones do, in the page's global scope. The new script carries the held
 * one's attributes and nonce and is appended to the same `<head>`/`<body>` (React 19 skips nodes there it did
 * not render, so hydration is unaffected).
 */
export const DASH_TAGS_LOADER_JS =
  '(function(w,d){if(w.__dashTagsLoader)return;w.__dashTagsLoader=1;' +
  'function run(kind){var list=d.querySelectorAll(\'script[type="text/plain"][data-dash-load="\'+kind+\'"]\');' +
  'for(var i=0;i<list.length;i++){var o=list[i];if(o.__dashRan)continue;o.__dashRan=1;' +
  'var s=d.createElement("script");' +
  'for(var j=0;j<o.attributes.length;j++){var a=o.attributes[j],n=a.name;' +
  'if(n==="type"||n==="nonce"||(n.indexOf("data-dash-")===0&&n!=="data-dash-tag"))continue;s.setAttribute(n,a.value)}' +
  'var t=o.getAttribute("data-dash-type");if(t)s.setAttribute("type",t);if(o.nonce)s.nonce=o.nonce;' +
  'var src=o.getAttribute("data-dash-src");if(src){s.async=false;s.src=src}else{s.text=o.text}' +
  '(o.parentNode===d.head?d.head:(d.body||d.head)).appendChild(s)}}' +
  'function idle(f){(w.requestIdleCallback||function(g){setTimeout(g,1)})(f)}' +
  'function lazy(){idle(function(){run("lazy")})}' +
  'function ready(){run("after_interactive");if(d.readyState==="complete")lazy();else w.addEventListener("load",lazy)}' +
  'if(d.readyState==="loading")d.addEventListener("DOMContentLoaded",ready);else ready()})(window,document);';

/** The loader's `<script>` (id `dash-tags-loader`). */
export function renderTagsLoader(key: string, nonce?: string): ReactElement {
  return createElement("script", { key, id: "dash-tags-loader", nonce, dangerouslySetInnerHTML: { __html: DASH_TAGS_LOADER_JS } });
}

/**
 * A deferred script node as server HTML. An "after interactive" script with a `src` is a real
 * `<script defer src>` (it never blocks parsing and runs once the document is parsed). Everything else (inline
 * code, idle scripts) is held as `<script type="text/plain" data-dash-load="after_interactive|lazy">` for the
 * loader to run at that moment. Null for anything that is not a deferred script or fails the checks.
 */
export function renderDeferredTagNode(node: TagNode, key: string, nonce?: string): ReactElement | null {
  if (!isDeferredNode(node)) return null;
  const n: any = node;
  const attrs = reactAttrs(n.attrs, SCRIPT_ATTRS);
  delete attrs.async;
  delete attrs.defer;
  const tagData = typeof n.tag === "string" && n.tag ? { "data-dash-tag": n.tag } : {};
  if (typeof n.src === "string") {
    if (!isHttps(n.src)) return null;
    if (n.load === "after_interactive") {
      return createElement("script", { key, nonce, ...attrs, ...tagData, defer: true, src: n.src.trim() });
    }
  } else if (typeof n.inline !== "string" || closesScript(n.inline)) {
    return null;
  }
  const props: Record<string, any> = { key, nonce, ...attrs, ...tagData };
  if (typeof props.type === "string" && props.type) props["data-dash-type"] = props.type;
  props.type = "text/plain";
  props["data-dash-load"] = n.load;
  if (typeof n.src === "string") return createElement("script", { ...props, "data-dash-src": n.src.trim() });
  return createElement("script", { ...props, dangerouslySetInnerHTML: { __html: n.inline } });
}

/** True when the node renders as a held script that needs the loader. */
export function needsTagsLoader(node: TagNode): boolean {
  if (!isDeferredNode(node)) return false;
  const n: any = node;
  return !(typeof n.src === "string" && n.load === "after_interactive");
}

/**
 * Every node of a list as server HTML, in the server's order, deferred scripts included, followed by the
 * loader when a held script needs it. This is what `DashHeadTags` and `DashBodyTags` render.
 */
export function renderTagNodesSSR(nodes: TagNode[], region: TagRegion, nonce?: string, prefix = "dash-tag"): ReactElement[] {
  const out: ReactElement[] = [];
  let held = false;
  (Array.isArray(nodes) ? nodes : []).forEach((node, i) => {
    const key = `${prefix}-${i}`;
    const el = isDeferredNode(node) ? renderDeferredTagNode(node, key, nonce) : renderTagNode(node, region, key, nonce);
    if (!el) return;
    out.push(el);
    if (needsTagsLoader(node)) held = true;
  });
  if (held) out.push(renderTagsLoader(`${prefix}-loader`, nonce));
  return out;
}
