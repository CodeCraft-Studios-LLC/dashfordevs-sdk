/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * dash4devs/next: Tag Manager for Next.js App Router sites. Server Components that render the published
 * head and body tags, Metadata verification, the CSP sources to allow, and the signed revalidate route.
 * `next` is an optional peer dependency; the main dash4devs entry never imports it.
 */

/**
 *   // app/layout.tsx
 *   import { DashHeadTags, DashBodyTags } from "dash4devs/next";
 *   <html><head><DashHeadTags dash={dash} /></head>
 *   <body><DashBodyTags dash={dash} placement="start" />{children}<DashBodyTags dash={dash} placement="end" /></body></html>
 *
 * Every load goes to Next's Data Cache under the "dash-tags" tag (5 minutes, or until the publish
 * call revalidates it). A failed load renders nothing: a tag outage never breaks the site.
 *
 * Every tag is in the HTML the server sends, deferred ones included: "after interactive" scripts with a src
 * are `<script defer>`, inline and idle ones are held as `<script type="text/plain" data-dash-load>` and run
 * by a small inline loader (DASH_TAGS_LOADER_JS) once the page is parsed or idle.
 */

import { createElement, Fragment, type ReactElement } from "react";
import {
  emptyTagPayload,
  type TagLoadFetchOptions,
  type TagLoadOptions,
  type TagNode,
  type TagPayload,
} from "../services/tagmanager.js";
import { DASH_TAGS_LOADER_JS, needsTagsLoader, renderTagNodesSSR } from "./render.js";
import { DASH_TAGS_CACHE_TAG, sha256Base64 } from "./revalidate.js";

export { DashTagScripts } from "./DashTagScripts.js";
export type { DashTagScriptsProps } from "./DashTagScripts.js";
export {
  renderTagNode,
  renderTagNodes,
  renderTagNodesSSR,
  renderDeferredTagNode,
  renderTagsLoader,
  isDeferredNode,
  DASH_TAGS_LOADER_JS,
} from "./render.js";
export {
  DASH_TAGS_CACHE_TAG,
  DASH_TAGS_SIGNATURE_WINDOW,
  dashTagsRevalidate,
  verifyDashTagsSignature,
} from "./revalidate.js";
export type { DashTagsSignatureCheck } from "./revalidate.js";

/** Anything with `tagmanager.tags.load` (a DashClient). */
export interface DashTagsClient {
  tagmanager: { tags: { load: (options?: TagLoadOptions, fetchOptions?: TagLoadFetchOptions) => Promise<TagPayload> } };
}

export interface DashTagsLoadOptions extends TagLoadOptions {
  /** Seconds Next keeps the tags (default 300); publish revalidates sooner through `dashTagsRevalidate`. */
  revalidate?: number | false;
}

export interface DashTagsProps extends DashTagsLoadOptions {
  dash: DashTagsClient;
  /** The request's CSP nonce, stamped on every script and style. */
  nonce?: string;
}

const warned = new Set<string>();

/**
 * The published tags through Next's Data Cache (`next: { tags: ["dash-tags"], revalidate: 300 }`).
 * Never throws: on any error it answers an empty payload.
 */
export async function loadDashTags(dash: DashTagsClient, options: DashTagsLoadOptions = {}): Promise<TagPayload> {
  const { revalidate = 300, ...load } = options;
  try {
    return await dash.tagmanager.tags.load(load, { next: { tags: [DASH_TAGS_CACHE_TAG], revalidate } });
  } catch (err: any) {
    const code = String(err?.code || err?.name || "error");
    if (!warned.has(code)) {
      warned.add(code);
      console.warn(`[dash4devs] Tag Manager tags not loaded (${code}${err?.status ? ` ${err.status}` : ""}); rendering none.`);
    }
    return emptyTagPayload();
  }
}

/** Meta names the site-verification vendors use (rendered by Next when you use `dashVerification`). */
const VERIFICATION_META = new Set([
  "google-site-verification",
  "msvalidate.01",
  "facebook-domain-verification",
  "p:domain_verify",
  "yandex-verification",
  "y_key",
]);

function isVerificationMeta(node: TagNode, other: Set<string>): boolean {
  if (node?.t !== "meta") return false;
  const name = String((node.attrs as any)?.name ?? "").toLowerCase();
  return VERIFICATION_META.has(name) || other.has(name);
}

/** The nodes as server HTML (deferred scripts included, see renderTagNodesSSR), or null when there are none. */
function ssr(nodes: TagNode[], region: "head" | "body", nonce: string | undefined, prefix: string): ReactElement | null {
  const elements = renderTagNodesSSR(nodes, region, nonce, prefix);
  return elements.length ? createElement(Fragment, null, ...elements) : null;
}

/**
 * The published head tags. Put it inside `<head>` of a layout; `scope="authenticated"` in an account
 * route group. Pass `verification={false}` when `generateMetadata` already uses `dashVerification`.
 */
export async function DashHeadTags(props: DashTagsProps & { verification?: boolean }): Promise<ReactElement | null> {
  try {
    const { dash, nonce, verification = true, ...options } = props;
    const payload = await loadDashTags(dash, options);
    let nodes = payload.head;
    if (!verification) {
      const other = new Set(Object.keys(payload.verification?.other || {}).map((k) => k.toLowerCase()));
      nodes = nodes.filter((n) => !isVerificationMeta(n, other));
    }
    return ssr(nodes, "head", nonce, "dash-head");
  } catch {
    return null;
  }
}

/**
 * The published body tags (scripts and `<noscript>` pixels). `placement="start"` as the first child of
 * `<body>`, `placement="end"` as the last; the default `"all"` renders both lists in one place.
 */
export async function DashBodyTags(props: DashTagsProps & { placement?: "start" | "end" | "all" }): Promise<ReactElement | null> {
  try {
    const { dash, nonce, placement = "all", ...options } = props;
    const payload = await loadDashTags(dash, options);
    const nodes =
      placement === "start" ? payload.bodyStart : placement === "end" ? payload.bodyEnd : [...payload.bodyStart, ...payload.bodyEnd];
    return ssr(nodes, "body", nonce, `dash-body-${placement}`);
  } catch {
    return null;
  }
}

/** Next's `Metadata["verification"]` shape. */
export interface DashVerification {
  google?: string;
  yahoo?: string;
  yandex?: string;
  me?: string;
  other?: Record<string, string | string[]>;
}

/**
 * Site-verification values for `generateMetadata` (Next renders the metas).
 *
 * @example
 * export async function generateMetadata() { return { verification: await dashVerification(dash) }; }
 */
export async function dashVerification(dash: DashTagsClient, options: DashTagsLoadOptions = {}): Promise<DashVerification> {
  const { verification } = await loadDashTags(dash, options);
  const out: DashVerification = {};
  for (const k of ["google", "yahoo", "yandex", "me"] as const) {
    const v = (verification as any)?.[k];
    if (typeof v === "string" && v) out[k] = v;
  }
  const other: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(verification?.other || {})) {
    if (typeof value === "string" && value) other[name] = value;
    else if (Array.isArray(value)) {
      const list = value.filter((v): v is string => typeof v === "string" && !!v);
      if (list.length) other[name] = list;
    }
  }
  if (Object.keys(other).length) out.other = other;
  return out;
}

/** CSP sources to merge into the site's policy, keyed by directive. */
export interface DashTagsCsp {
  "script-src": string[];
  "style-src": string[];
  "connect-src": string[];
  "img-src": string[];
  "frame-src": string[];
}

const uniq = (list: string[]) => Array.from(new Set(list.filter((s) => typeof s === "string" && s.trim()))).map((s) => s.trim());

/**
 * Origins and inline hashes the published tags need, per CSP directive. Merge them into the site's
 * policy (next.config or proxy). Empty lists when nothing is published or the load fails.
 *
 * @example
 * const extra = await dashTagsCsp(dash);
 * const scriptSrc = ["'self'", ...extra["script-src"]].join(" ");
 */
export async function dashTagsCsp(dash: DashTagsClient, options: DashTagsLoadOptions = {}): Promise<DashTagsCsp> {
  const payload = await loadDashTags(dash, options);
  const { csp } = payload;
  const nodes = [...payload.head, ...payload.bodyStart, ...payload.bodyEnd];
  const styleHashes = new Set(nodes.filter((n) => n?.t === "style" && n.hash).map((n) => n.hash as string));
  const scriptHashes = nodes.filter((n) => n?.t === "script" && n.hash).map((n) => n.hash as string);
  const rest = csp.hashes.filter((h) => !styleHashes.has(h));
  // Held deferred scripts run through the loader's own inline script: allow it by hash too.
  const loader = nodes.some(needsTagsLoader) ? [`'sha256-${await sha256Base64(DASH_TAGS_LOADER_JS)}'`] : [];
  return {
    "script-src": uniq([...csp.script, ...scriptHashes, ...rest, ...loader]),
    "style-src": uniq([...csp.style, ...styleHashes]),
    "connect-src": uniq(csp.connect),
    "img-src": uniq(csp.img),
    "frame-src": uniq(csp.frame),
  };
}
