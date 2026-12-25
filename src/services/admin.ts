/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 */

/**
 * Admin CRUD module - secret keys (sk_*) only, server-side only.
 *
 * `dash.admin` exists only when the client was created with an sk_ key, and
 * an sk_ key cannot be used in a browser (the constructor throws).
 *
 * Several list endpoints take `search` as a query parameter (orders,
 * customers, contact forms). Searching by email or name puts that value in
 * the URL and therefore in server access logs; the paths are fixed by the API
 * contract, so prefer searching by order number or id where you can.
 */

import type { DashClient } from "../client.js";
import { withServerCode } from "../core/errors.js";
import { seg } from "../core/url-guard.js";

type Q = Record<string, string | number | boolean | undefined>;
type Data = Record<string, any>;

export interface SendEmailInput {
  from: string;
  to: string | string[];
  subject?: string;
  html?: string;
  text?: string;
  /** Slug of one of the organization's email templates; rendered with `data`. */
  template?: string;
  data?: Data;
  reply_to?: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
}

export interface SentEmail {
  id: string;
  status: string;
  [key: string]: any;
}

export interface PageGroupRow {
  id: string;
  name: string;
  plural_name: string;
  slug: string;
  items: number;
  /** "Publish to": the websites it is shown on, by id; [] = every one. */
  website_ids?: string[];
}

export interface PageItemInput {
  title: string;
  excerpt: string;
  content: string;
  status: "published" | "draft" | string;
  display_order: number;
  seo_title: string;
  seo_description: string;
  metadata: Record<string, any>;
  custom_fields: Record<string, any>;
  /** "Publish to": the websites it is shown on, by id; [] = every one. Shown where its group is too. */
  website_ids?: string[];
}

export interface PageItemRow extends PageItemInput {
  id: string;
  page_type: string;
  slug: string;
  created_at: string | null;
}

function fileName(file: Blob, fallback: string): string {
  const named = (file as { name?: unknown }).name;
  return typeof named === "string" && named ? named : fallback;
}

function qs(params: Q, keys: string[]): string {
  const p = new URLSearchParams();
  for (const k of keys) {
    const v = params[k];
    if (k === "active") {
      if (v !== undefined) p.set(k, String(v));
    } else if (v) {
      p.set(k, String(v));
    }
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export class AdminModule {
  client: DashClient;
  constructor(client: DashClient) {
    this.client = client;
  }

  _u(path: string): string {
    return `${this.client.baseURL}/api/storefront/admin/${path}`;
  }
  _get(path: string): Promise<any> {
    return this.client._fetch(this._u(path));
  }
  _send(path: string, method: string, data?: unknown): Promise<any> {
    const init: Record<string, any> = { method };
    if (data !== undefined) init.body = JSON.stringify(data);
    return this.client._fetch(this._u(path), init);
  }

  // ─── Products ───────────────────────────────────────────────────────
  listProducts(options: { page?: number; per_page?: number; search?: string; category?: string; active?: boolean } = {}) {
    return this._get(`products${qs(options, ["page", "per_page", "search", "category", "active"])}`);
  }
  getProduct(productId: string) {
    return this._get(`products/${seg(productId)}`);
  }
  createProduct(data: Data) {
    return this._send("products", "POST", data);
  }
  updateProduct(productId: string, data: Data) {
    return this._send(`products/${seg(productId)}`, "PUT", data);
  }
  deleteProduct(productId: string) {
    return this._send(`products/${seg(productId)}`, "DELETE");
  }
  importProducts(data: Data) {
    return this._send("products/import", "POST", data);
  }

  // ─── Categories ─────────────────────────────────────────────────────
  listCategories(options: { tree?: boolean } = {}) {
    return this._get(`categories${options.tree ? "?tree=true" : ""}`);
  }
  getCategory(categoryId: string) {
    return this._get(`categories/${seg(categoryId)}`);
  }
  createCategory(data: Data) {
    return this._send("categories", "POST", data);
  }
  updateCategory(categoryId: string, data: Data) {
    return this._send(`categories/${seg(categoryId)}`, "PUT", data);
  }
  deleteCategory(categoryId: string) {
    return this._send(`categories/${seg(categoryId)}`, "DELETE");
  }
  importCategories(data: Data) {
    return this._send("categories/import", "POST", data);
  }

  // ─── Brands ─────────────────────────────────────────────────────────
  listBrands() {
    return this._get("brands");
  }
  createBrand(data: Data) {
    return this._send("brands", "POST", data);
  }
  updateBrand(brandId: string, data: Data) {
    return this._send(`brands/${seg(brandId)}`, "PUT", data);
  }
  deleteBrand(brandId: string) {
    return this._send(`brands/${seg(brandId)}`, "DELETE");
  }

  // ─── Blog ───────────────────────────────────────────────────────────
  listPosts(options: { page?: number; search?: string; status?: string } = {}) {
    return this._get(`blog/posts${qs(options, ["page", "search", "status"])}`);
  }
  getPost(postId: string) {
    return this._get(`blog/posts/${seg(postId)}`);
  }
  createPost(data: Data) {
    return this._send("blog/posts", "POST", data);
  }
  updatePost(postId: string, data: Data) {
    return this._send(`blog/posts/${seg(postId)}`, "PUT", data);
  }
  deletePost(postId: string) {
    return this._send(`blog/posts/${seg(postId)}`, "DELETE");
  }

  // ─── Reviews ────────────────────────────────────────────────────────
  listReviews(options: { page?: number; product?: string; status?: string } = {}) {
    return this._get(`reviews${qs(options, ["page", "product", "status"])}`);
  }
  updateReview(reviewId: string, data: Data) {
    return this._send(`reviews/${seg(reviewId)}`, "PUT", data);
  }
  deleteReview(reviewId: string) {
    return this._send(`reviews/${seg(reviewId)}`, "DELETE");
  }

  // ─── Contact forms ──────────────────────────────────────────────────
  listContactForms(options: { status?: string; search?: string } = {}) {
    return this._get(`contact-forms${qs(options, ["status", "search"])}`);
  }
  getContactForm(formId: string) {
    return this._get(`contact-forms/${seg(formId)}`);
  }
  updateContactForm(formId: string, data: Data) {
    return this._send(`contact-forms/${seg(formId)}`, "PUT", data);
  }
  deleteContactForm(formId: string) {
    return this._send(`contact-forms/${seg(formId)}`, "DELETE");
  }
  replyContactForm(formId: string, body: string) {
    return this._send(`contact-forms/${seg(formId)}/reply`, "POST", { body });
  }
  listContactFormReplies(formId: string) {
    return this._get(`contact-forms/${seg(formId)}/replies`);
  }

  // ─── Orders ─────────────────────────────────────────────────────────
  listOrders(options: { page?: number; status?: string; search?: string } = {}) {
    return this._get(`orders${qs(options, ["page", "status", "search"])}`);
  }
  getOrder(orderId: string) {
    return this._get(`orders/${seg(orderId)}`);
  }
  updateOrder(orderId: string, data: Data) {
    return this._send(`orders/${seg(orderId)}`, "PUT", data);
  }

  // ─── Customers ──────────────────────────────────────────────────────
  listCustomers(options: { page?: number; search?: string } = {}) {
    return this._get(`customers${qs(options, ["page", "search"])}`);
  }
  getCustomer(customerId: string) {
    return this._get(`customers/${seg(customerId)}`);
  }
  updateCustomer(customerId: string, data: Data) {
    return this._send(`customers/${seg(customerId)}`, "PUT", data);
  }

  // ─── Media ──────────────────────────────────────────────────────────
  listMedia(options: { folder?: string; search?: string } = {}) {
    return this._get(`media${qs(options, ["folder", "search"])}`);
  }
  deleteMedia(mediaId: string) {
    return this._send(`media/${seg(mediaId)}`, "DELETE");
  }

  // ─── Emails ─────────────────────────────────────────────────────────
  // The emails API with this client's sk_ key (one key, all services: there is
  // no separate emails key). `from` is a mailbox the organization owns.
  // `template` + `data` render one of the organization's email templates;
  // `idempotencyKey` makes a retried send never send twice.
  sendEmail(data: SendEmailInput, options: { idempotencyKey?: string } = {}): Promise<SentEmail> {
    const headers: Record<string, string> = {};
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
    // A personal `from` its owner has not opened to the API: 403, code `personal_mailbox_api_disabled`.
    return this.client
      ._fetch(`${this.client.baseURL}/emails/v1/emails`, {
        method: "POST",
        body: JSON.stringify(data),
        headers,
      })
      .catch((err: unknown) => {
        throw withServerCode(err);
      });
  }
  /** Delivery status of one sent message. */
  getEmail(messageId: string): Promise<SentEmail> {
    return this.client._fetch(`${this.client.baseURL}/emails/v1/emails/${encodeURIComponent(messageId)}`);
  }
  /** The addresses this organization can send from. */
  listMailboxes(): Promise<{ mailboxes: Data[] }> {
    return this.client._fetch(`${this.client.baseURL}/emails/v1/mailboxes`);
  }
  // The inbox's threads (emails comms/storefront_threads.py, 2026-12-14). Shared addresses only (info@,
  // orders@...), and personal ones their owner opened to the API; a HIPAA organization gets metadata
  // only, and secure messages are never returned. Replies go out from the thread's own address.
  listEmailThreads(options: { filter?: string; search?: string } = {}) {
    return this._get(`emails/threads${qs(options, ["filter", "search"])}`);
  }
  getEmailThread(threadId: string) {
    return this._get(`emails/threads/${seg(threadId)}`);
  }
  replyToThread(threadId: string, data: Data) {
    return this._send(`emails/threads/${seg(threadId)}/reply`, "POST", data);
  }

  // ─── Page groups (the site's CMS rows) ──────────────────────────────
  // Creates are idempotent: an existing slug answers 200 with that row.
  // updatePageItem merges `metadata` and `custom_fields` into what is there.
  // `group` and `itemSlug` are slugs; an id works too, and is needed where two
  // websites each have a row with that slug (the slug alone is then a 409).
  _pg(group?: string, item?: string, tail = ""): string {
    let path = "page-groups";
    if (group !== undefined) path += `/${encodeURIComponent(group)}/items`;
    if (item !== undefined) path += `/${encodeURIComponent(item)}`;
    return path + tail;
  }
  listPageGroups(): Promise<{ page_groups: PageGroupRow[] }> {
    return this._get(this._pg());
  }
  createPageGroup(data: {
    name: string;
    slug?: string;
    plural_name?: string;
    website_ids?: string[];
  }): Promise<{ page_group: PageGroupRow }> {
    return this._send(this._pg(), "POST", data);
  }
  listPageItems(group: string): Promise<{ items: PageItemRow[] }> {
    return this._get(this._pg(group));
  }
  getPageItem(group: string, itemSlug: string): Promise<{ item: PageItemRow }> {
    return this._get(this._pg(group, itemSlug));
  }
  createPageItem(group: string, data: PageItemInput & { title: string; slug?: string }): Promise<{ item: PageItemRow }> {
    return this._send(this._pg(group), "POST", data);
  }
  updatePageItem(group: string, itemSlug: string, data: Partial<PageItemInput>): Promise<{ item: PageItemRow }> {
    return this._send(this._pg(group, itemSlug), "PATCH", data);
  }
  deletePageItem(group: string, itemSlug: string): Promise<{ deleted: boolean }> {
    return this._send(this._pg(group, itemSlug), "DELETE");
  }
  listPageItemImages(group: string, itemSlug: string): Promise<{ images: Array<{ name: string; url: string; alt_text: string }> }> {
    return this._get(this._pg(group, itemSlug, "/images"));
  }
  /** Create or replace a named image slot (e.g. "hero") on an item. Images only, stored on the CDN. */
  uploadPageItemImage(
    group: string,
    itemSlug: string,
    data: { name: string; file: Blob; filename?: string; altText?: string; label?: string }
  ): Promise<{ image: { name: string; url: string; alt_text: string } }> {
    if (!data || !data.name || !data.file) throw new Error("uploadPageItemImage: name and file are required");
    const form = new FormData();
    form.append("name", data.name);
    form.append("image", data.file, data.filename || fileName(data.file, data.name));
    if (data.altText) form.append("alt_text", data.altText);
    if (data.label) form.append("label", data.label);
    return this.client._fetch(this._u(this._pg(group, itemSlug, "/images")), { method: "POST", body: form });
  }
  deletePageItemImage(group: string, itemSlug: string, name: string): Promise<{ deleted: boolean }> {
    return this._send(this._pg(group, itemSlug, `/images?name=${encodeURIComponent(name)}`), "DELETE");
  }
  listPageItemGallery(group: string, itemSlug: string): Promise<{ gallery: Array<{ id: string; url: string; alt_text: string; order: number }> }> {
    return this._get(this._pg(group, itemSlug, "/gallery"));
  }
  /** Append up to 20 images to an item's gallery (all are checked before any is stored). */
  addPageItemGallery(
    group: string,
    itemSlug: string,
    files: Blob[],
    options: { altText?: string } = {}
  ): Promise<{ gallery: Array<{ id: string; url: string }> }> {
    if (!Array.isArray(files) || files.length === 0) throw new Error("addPageItemGallery: at least one file is required");
    const form = new FormData();
    files.forEach((f, i) => form.append("images", f, fileName(f, `image-${i + 1}`)));
    if (options.altText) form.append("alt_text", options.altText);
    return this.client._fetch(this._u(this._pg(group, itemSlug, "/gallery")), { method: "POST", body: form });
  }

  // ─── Discount codes ─────────────────────────────────────────────────
  listDiscountCodes(options: { search?: string } = {}) {
    return this._get(`discount-codes${qs(options, ["search"])}`);
  }
  createDiscountCode(data: Data) {
    return this._send("discount-codes", "POST", data);
  }
  updateDiscountCode(codeId: string, data: Data) {
    return this._send(`discount-codes/${seg(codeId)}`, "PUT", data);
  }
  deleteDiscountCode(codeId: string) {
    return this._send(`discount-codes/${seg(codeId)}`, "DELETE");
  }

  // ─── Product attributes & options ───────────────────────────────────
  listProductVariations(productId: string) {
    return this._get(`products/${seg(productId)}/attributes`);
  }
  createProductAttribute(productId: string, data: Data) {
    return this._send(`products/${seg(productId)}/attributes`, "POST", data);
  }
  updateProductAttribute(productId: string, attributeId: string, data: Data) {
    return this._send(`products/${seg(productId)}/attributes/${seg(attributeId)}`, "PUT", data);
  }
  deleteProductAttribute(productId: string, attributeId: string) {
    return this._send(`products/${seg(productId)}/attributes/${seg(attributeId)}`, "DELETE");
  }
  createVariation(productId: string, attributeId: string, data: Data) {
    return this._send(`products/${seg(productId)}/attributes/${seg(attributeId)}/options`, "POST", data);
  }
  updateVariation(productId: string, attributeId: string, optionId: string, data: Data) {
    return this._send(`products/${seg(productId)}/attributes/${seg(attributeId)}/options/${seg(optionId)}`, "PUT", data);
  }
  deleteVariation(productId: string, attributeId: string, optionId: string) {
    return this._send(`products/${seg(productId)}/attributes/${seg(attributeId)}/options/${seg(optionId)}`, "DELETE");
  }

  // ─── Product sizes ──────────────────────────────────────────────────
  listProductSizes(productId: string) {
    return this._get(`products/${seg(productId)}/sizes`);
  }
  createProductSize(productId: string, data: Data) {
    return this._send(`products/${seg(productId)}/sizes`, "POST", data);
  }
  updateProductSize(productId: string, sizeId: string, data: Data) {
    return this._send(`products/${seg(productId)}/sizes/${seg(sizeId)}`, "PUT", data);
  }
  deleteProductSize(productId: string, sizeId: string) {
    return this._send(`products/${seg(productId)}/sizes/${seg(sizeId)}`, "DELETE");
  }

  // ─── Product files ──────────────────────────────────────────────────
  listProductFiles(productId: string) {
    return this._get(`products/${seg(productId)}/files`);
  }
  deleteProductFile(productId: string, fileId: string) {
    return this._send(`products/${seg(productId)}/files/${seg(fileId)}`, "DELETE");
  }

  // ─── Blog categories ────────────────────────────────────────────────
  listBlogCategories() {
    return this._get("blog/categories");
  }
  createBlogCategory(data: Data) {
    return this._send("blog/categories", "POST", data);
  }
  updateBlogCategory(categoryId: string, data: Data) {
    return this._send(`blog/categories/${seg(categoryId)}`, "PUT", data);
  }
  deleteBlogCategory(categoryId: string) {
    return this._send(`blog/categories/${seg(categoryId)}`, "DELETE");
  }
}

export default AdminModule;
