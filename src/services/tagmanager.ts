/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * Tag Manager (tagmanager.dashfordevs.com): the head and body tags an organization publishes for its site.
 * `tags.load()` reads the published container with the public key; everything else is the secret-key admin
 * API the editor uses (containers, tags, publish, versions).
 */

import type { DashClient } from "../client.js";
import { DashApiError, isDashApiError } from "../core/errors.js";
import type { DashFetchOptions, NextFetchOptions } from "../core/transport.js";

// =============================================================================
// TYPES (the analytics `tags` app's JSON, papi passes it through)
// =============================================================================

export type TagCategory = "necessary" | "functional" | "analytics" | "marketing";
export type TagLoad = "sync" | "async" | "defer" | "after_interactive" | "lazy";
export type TagPlacement = "head" | "body_start" | "body_end";
export type TagScope = "public" | "authenticated" | "all";
export type TagKind = "template" | "custom_html" | "script_src" | "meta" | "link";
export type TagEnv = "production" | "preview";
export type TagAttrs = Record<string, string | boolean>;

/** What every node of a published snapshot carries besides its element. */
export interface TagNodeMeta {
  /** The tag id (`tag__...`) this node came from. */
  tag?: string;
  category?: TagCategory;
  load?: TagLoad;
  priority?: number;
  /** `'sha256-<base64>'` of an inline script or style body, for a CSP. */
  hash?: string;
  /** Held until consent is granted (consent mode, phase 2). */
  inert?: boolean;
  consent?: string;
}

export type TagMetaNode = TagNodeMeta & { t: "meta"; attrs: TagAttrs };
export type TagLinkNode = TagNodeMeta & { t: "link"; attrs: TagAttrs };
export type TagScriptSrcNode = TagNodeMeta & { t: "script"; src: string; inline?: undefined; attrs?: TagAttrs };
export type TagScriptInlineNode = TagNodeMeta & { t: "script"; inline: string; src?: undefined; attrs?: TagAttrs };
export type TagStyleNode = TagNodeMeta & { t: "style"; inline: string; attrs?: TagAttrs };
/** Body only; the server allows nothing but `<img>` inside. */
export type TagNoscriptNode = TagNodeMeta & { t: "noscript"; html: string };

/** One element of a parsed snippet. Nothing outside these six is ever rendered. */
export type TagNode =
  | TagMetaNode
  | TagLinkNode
  | TagScriptSrcNode
  | TagScriptInlineNode
  | TagStyleNode
  | TagNoscriptNode;

export interface TagsCspSources {
  script: string[];
  connect: string[];
  img: string[];
  frame: string[];
  style: string[];
  /** `'sha256-...'` of every inline body. */
  hashes: string[];
}

/** `dash.tagmanager.tags.load()`: the published container for this site. */
export interface TagPayload {
  /** Published version number; null when nothing is published. */
  version: number | null;
  container: string | null;
  hipaa: boolean;
  head: TagNode[];
  bodyStart: TagNode[];
  bodyEnd: TagNode[];
  verification: {
    google?: string;
    yandex?: string;
    yahoo?: string;
    me?: string;
    other?: Record<string, string | string[]>;
  };
  consent: { mode: "off" | "banner" | "gpc_only" | string; defaults: Record<string, boolean> };
  csp: TagsCspSources;
}

export interface TagLoadOptions {
  /** Which route group is rendering: `public` (default), `authenticated` or `all`. */
  scope?: TagScope;
  /** A container id (`tagc__...`); default: the organization's default container. */
  container?: string;
  /** The site's host (`example.com`): picks the container whose domains list it. */
  host?: string;
  env?: TagEnv;
  /** Signed preview token (phase 2; the server accepts and ignores it for now). */
  preview?: string;
}

export interface TagVendorField {
  key: string;
  label: string;
  pattern?: string;
  placeholder?: string;
}

export interface TagVendor {
  slug: string;
  name: string;
  category: TagCategory;
  fields: TagVendorField[];
  origins: Partial<Record<"script" | "connect" | "img" | "frame" | "style", string[]>>;
  hipaa: "allowed" | "blocked";
  kind: "template" | "verification";
}

export interface TagContainer {
  id: string;
  name: string;
  domains: string[];
  is_default: boolean;
  consent: { mode: string; defaults: Record<string, boolean> };
  revalidate: { kind: "next_ssr" | "static_rebuild" | "none" | string; url: string | null; has_secret: boolean };
  live: { number: number; published_at: string; published_by: string | null } | null;
  draft_changes: number;
  tag_count: number;
  created_at: string;
  updated_at: string;
}

export interface TagContainerInput {
  name?: string;
  domains?: string[];
  is_default?: boolean;
  consent?: { mode?: string; defaults?: Record<string, boolean> };
  revalidate?: { kind?: string; url?: string | null };
}

export interface Tag {
  id: string;
  name: string;
  kind: TagKind;
  vendor: { slug: string; name: string } | null;
  params: Record<string, string>;
  code: string;
  nodes: TagNode[];
  origins: Partial<TagsCspSources>;
  placement: TagPlacement;
  priority: number;
  load: TagLoad;
  consent_category: TagCategory;
  scope: TagScope;
  page_rules: { include: string[]; exclude: string[] };
  environments: string[];
  enabled: boolean;
  attested_local: boolean;
  hipaa: { verdict: "allowed" | "blocked"; reason: string };
  status: "new" | "changed" | "published";
  created_at: string;
  updated_at: string;
  updated_by: string | null;
}

/** Fields a tag is created or patched with (the server fills the rest). */
export type TagInput = Partial<
  Pick<
    Tag,
    | "name"
    | "kind"
    | "params"
    | "code"
    | "placement"
    | "priority"
    | "load"
    | "consent_category"
    | "scope"
    | "page_rules"
    | "environments"
    | "enabled"
    | "attested_local"
  >
> & { vendor?: string | null };

export interface TagVersion {
  number: number;
  notes: string;
  published_by: string | null;
  published_at: string;
  tag_count: number;
  hipaa_applied: boolean;
  live: boolean;
}

export interface TagPublishResult {
  version: TagVersion | number;
  csp: TagsCspSources;
  warnings: string[];
  revalidate: { ok: boolean; status: number | null } | null;
}

/** Fetch extras for `tags.load()` (Next's Data Cache, a timeout). */
export interface TagLoadFetchOptions {
  next?: NextFetchOptions;
  cache?: RequestCache;
  timeoutMs?: number;
}

/** The answer papi gives while Tag Manager is not open to every organization (403). */
export const COMING_SOON = "coming_soon";

/** True for the 403 Tag Manager answers until it opens to every organization. */
export function isComingSoonError(err: unknown): err is DashApiError {
  return isDashApiError(err) && err.code === COMING_SOON;
}

// =============================================================================
// MODULE
// =============================================================================

const enc = encodeURIComponent;

/**
 * Tag Manager answers `{ error: "<sentence>", code: "<code>" }`. The transport
 * takes `code` from `error`, so put the server's real code back on the error
 * (`coming_soon`, `parse_error`, `step_up_required`...); the sentence stays the message.
 */
function withServerCode(err: unknown): unknown {
  if (!isDashApiError(err)) return err;
  const code = err.details && typeof err.details === "object" ? err.details.code : undefined;
  if (typeof code !== "string" || !code || code === err.code) return err;
  return new DashApiError({
    message: err.message,
    status: err.status,
    code,
    details: err.details,
    method: err.method,
    url: err.url,
    requestId: err.requestId,
    retryable: err.retryable,
    cause: err,
  });
}

export class TagManagerModule {
  client: DashClient;

  readonly vendors: { list: () => Promise<{ vendors: TagVendor[] }> };
  readonly containers: {
    list: () => Promise<{ containers: TagContainer[] }>;
    get: (id: string) => Promise<{ container: TagContainer }>;
    create: (data: TagContainerInput & { name: string }) => Promise<{ container: TagContainer }>;
    update: (id: string, patch: TagContainerInput) => Promise<{ container: TagContainer }>;
    delete: (id: string) => Promise<Record<string, any>>;
  };
  readonly tags: {
    /** The published tags for this site (public `pk_` key is enough). */
    load: (options?: TagLoadOptions, fetchOptions?: TagLoadFetchOptions) => Promise<TagPayload>;
    list: (where: { container: string }) => Promise<{ tags: Tag[] }>;
    get: (where: { container: string; id: string }) => Promise<{ tag: Tag }>;
    create: (data: TagInput & { container: string; name: string }) => Promise<{ tag: Tag; warnings: string[] }>;
    update: (where: { container: string; id: string }, patch: TagInput) => Promise<{ tag: Tag; warnings: string[] }>;
    delete: (where: { container: string; id: string }) => Promise<Record<string, any>>;
  };
  readonly versions: {
    list: (where: { container: string }) => Promise<{ versions: TagVersion[] }>;
    /** Publishes a NEW version with version `number`'s snapshot. */
    rollback: (where: { container: string; number: number }) => Promise<{ version: TagVersion | number }>;
  };

  constructor(client: DashClient) {
    this.client = client;

    this.vendors = { list: () => this._admin("GET", "vendors") };

    this.containers = {
      list: () => this._admin("GET", "containers"),
      get: (id) => this._admin("GET", `containers/${enc(id)}`),
      create: (data) => this._admin("POST", "containers", data),
      update: (id, patch) => this._admin("PATCH", `containers/${enc(id)}`, patch),
      delete: (id) => this._admin("DELETE", `containers/${enc(id)}`),
    };

    this.tags = {
      load: (options = {}, fetchOptions = {}) => this._load(options, fetchOptions),
      list: ({ container }) => this._admin("GET", `containers/${enc(container)}/tags`),
      get: ({ container, id }) => this._admin("GET", `containers/${enc(container)}/tags/${enc(id)}`),
      create: ({ container, ...data }) => this._admin("POST", `containers/${enc(container)}/tags`, data),
      update: ({ container, id }, patch) => this._admin("PATCH", `containers/${enc(container)}/tags/${enc(id)}`, patch),
      delete: ({ container, id }) => this._admin("DELETE", `containers/${enc(container)}/tags/${enc(id)}`),
    };

    this.versions = {
      list: ({ container }) => this._admin("GET", `containers/${enc(container)}/versions`),
      rollback: ({ container, number }) =>
        this._admin("POST", `containers/${enc(container)}/versions/${enc(String(number))}/rollback`, {}),
    };
  }

  /** Publish the container's draft as a new version. Over an sk key a HIPAA org is refused (`step_up_required`). */
  publish({ container, notes = "" }: { container: string; notes?: string }): Promise<TagPublishResult> {
    return this._admin("POST", `containers/${enc(container)}/publish`, { notes });
  }

  async _load(options: TagLoadOptions, fetchOptions: TagLoadFetchOptions): Promise<TagPayload> {
    const p = new URLSearchParams();
    p.set("scope", options.scope || "public");
    if (options.container) p.set("container", options.container);
    if (options.host) p.set("host", options.host);
    if (options.env) p.set("env", options.env);
    if (options.preview) p.set("preview", options.preview);
    const init: DashFetchOptions = { method: "GET" };
    if (fetchOptions.next) init.next = fetchOptions.next;
    if (fetchOptions.cache) init.cache = fetchOptions.cache;
    if (typeof fetchOptions.timeoutMs === "number") init.timeoutMs = fetchOptions.timeoutMs;
    try {
      const data = await this.client._fetch<Partial<TagPayload>>(
        `${this.client.baseURL}/api/storefront/tags/published?${p.toString()}`,
        init
      );
      return normalizePayload(data);
    } catch (err) {
      throw withServerCode(err);
    }
  }

  async _admin<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.client.apiKey.startsWith("sk_")) {
      throw new DashApiError({
        message: "dash.tagmanager: this call needs a secret (sk_) key, server-side. Only tags.load() works with a public key.",
        status: 0,
        code: "secret_key_required",
        method,
        url: this._u(path),
      });
    }
    const init: DashFetchOptions = { method };
    if (body !== undefined) init.body = JSON.stringify(body);
    try {
      return await this.client._fetch<T>(this._u(path), init);
    } catch (err) {
      throw withServerCode(err);
    }
  }

  _u(path: string): string {
    return `${this.client.baseURL}/api/storefront/admin/tags/${path}`;
  }
}

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Every list present and every field the right type, whatever the server left out. */
export function normalizePayload(data: Partial<TagPayload> | null | undefined): TagPayload {
  const d: any = data && typeof data === "object" ? data : {};
  const csp: any = d.csp && typeof d.csp === "object" ? d.csp : {};
  const consent: any = d.consent && typeof d.consent === "object" ? d.consent : {};
  return {
    version: typeof d.version === "number" ? d.version : null,
    container: typeof d.container === "string" ? d.container : null,
    hipaa: d.hipaa === true,
    head: arr<TagNode>(d.head),
    bodyStart: arr<TagNode>(d.bodyStart),
    bodyEnd: arr<TagNode>(d.bodyEnd),
    verification: d.verification && typeof d.verification === "object" ? d.verification : {},
    consent: {
      mode: typeof consent.mode === "string" ? consent.mode : "off",
      defaults: consent.defaults && typeof consent.defaults === "object" ? consent.defaults : {},
    },
    csp: {
      script: arr<string>(csp.script),
      connect: arr<string>(csp.connect),
      img: arr<string>(csp.img),
      frame: arr<string>(csp.frame),
      style: arr<string>(csp.style),
      hashes: arr<string>(csp.hashes),
    },
  };
}

/** An empty payload: what the Next components render when a load fails. */
export function emptyTagPayload(): TagPayload {
  return normalizePayload({});
}
