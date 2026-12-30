# dash4devs (v2)

The storefront SDK for [DashForDevs](https://dashfordevs.com), by CodeCraft Studios: products,
categories, cart, checkout, customer accounts, content, analytics and the `dash4devs` build CLI,
for Next.js and any JavaScript site.

**v2 is a drop-in replacement for `dash4devs@0.1.x`.** Same imports, classes, methods, arguments,
return shapes, React components, CLI commands and environment variables. A store that only swaps
the package keeps working and keeps talking to the same API. See [MIGRATION.md](MIGRATION.md) for
the few intentional differences (all privacy or bug fixes) and [CHANGELOG.md](CHANGELOG.md).

```bash
npm install github:CodeCraftStudios/dash4devs-sdk#v0.2.0   # installed from GitHub (no npm); builds on install
```

```ts
import { DashClient } from "dash4devs";

const dash = new DashClient({ apiKey: process.env.NEXT_PUBLIC_DEVDASH_PUBLIC_KEY! });

const { global } = await dash.getGlobalData();
const { products } = await dash.products.list({ limit: 12, include: ["main_size"] });
const { items } = await dash.pageGroup("services").all();
```

## Choosing the API host

The SDK talks only to `https://papi.dashfordevs.com`, the DashForDevs public API (since 0.3.0). There
is nothing to choose. Older settings still work and change nothing:

| Setting | What happens |
|---|---|
| no setting | papi |
| `baseURL` / `apiBase` on `api.dashfordevs.com` (old stores' `NEXT_PUBLIC_DEVDASH_API_URL`) | rewritten to papi, path kept |
| `baseURL` / `apiBase` / `DASH4DEVS_API_URL` on `localhost`, `127.0.0.1` or `*.localhost` | kept, for a papi on your own machine |
| any other `baseURL` | ignored with a warning; papi |
| `target: "production"` or `"papi"`, `DASH4DEVS_TARGET` | papi |

```ts
dash.target;   // "papi", or "custom" for a local papi
dash.baseURL;  // the URL in use
```

## Several websites, one organization

An organization can run several websites and choose which one each blog post, page group, page and legal document is
published to (the dashboard's "Publish to"). Tell the SDK which website a site is, by its domain, and it is served
only what is published there. Since 0.7.0:

```bash
# .env.production of the site at asiroservices.com
NEXT_PUBLIC_DFD_WEBSITE=asiroservices.com
```

```ts
const dash = new DashClient({ apiKey, website: "asiroservices.com" }); // or without the variable
```

It goes on the blog, page group, legal document and sitemap reads (`?website=`) and on no other call; products,
categories, media, forms and carts are the organization's and the same on every site. `dash4devs build` reads the
same variable and keeps each website's files apart on the CDN, so set it for the build as well as for the running
site. A name the organization does not have is refused (`DashApiError` 400, code `unknown_website`), so when a
website's domain changes in DashForDevs, change the variable with it; a website id never changes.

Not set, nothing is sent: an organization with one site needs none of this, and one with several answers for its
default website.

## Keys: public in the browser, secret on the server

- `pk_*` public keys are safe in browser bundles (origin-checked by the API for live keys).
- `sk_*` secret keys bypass origin checks and unlock `dash.admin`. The client **throws** if it is
  created with an `sk_` key in a browser, or if any `NEXT_PUBLIC_*` variable holds a secret key
  (the variable's name is reported, never its value). The server startup banner masks keys.

Recommended Next.js layout (keeps the secret out of client bundles by construction):

```ts
// lib/dash.server.ts   (import only from server components, route handlers, server actions)
import "server-only";
import { DashClient } from "dash4devs";
import { assertServerOnlyKey } from "dash4devs/security";
assertServerOnlyKey(process.env.DEVDASH_SECRET_KEY);
export const dash = new DashClient({ apiKey: process.env.DEVDASH_SECRET_KEY! });

// lib/dash.client.ts   (browser)
import { DashClient } from "dash4devs";
export const dash = new DashClient({ apiKey: process.env.NEXT_PUBLIC_DEVDASH_PUBLIC_KEY! });
```

The single shared `lib/dash.ts` that picks `DEVDASH_SECRET_KEY` on the server and the public key in
the browser (the scaffold's pattern) is also safe, because a non-`NEXT_PUBLIC_` variable is never
inlined into a client bundle; the split above simply makes that impossible to get wrong.

Since 0.4.4 there is a server-only entry for the secret key, for Next route handlers, server actions and
backends that sync with DashForDevs (a client dashboard's contact forms, events, members):

```ts
import { createServerClient } from "dash4devs/server";
const dash = createServerClient(); // DFD_SECRET_KEY, else DEVDASH_SECRET_KEY; throws without an sk_ key
```

A bundler building for a browser resolves `dash4devs/server` to a stub that throws as soon as it loads
(the `browser` export condition), so a client component that imports it fails the page at once instead
of shipping the secret-key path. `createServerClient` also throws if it runs in a browser.

Since 0.4.5 a client dashboard's backend works with DashForDevs automations both ways. Its own events start
flows (the flow editor lists them under Dashboards), and a flow's Call Dashboard step posts to the dashboard's
`/api/automations/<action>`, signed with the dashboard's Call Dashboard secret (`DFD_AUTOMATIONS_SECRET`, made in
admin and shown once):

```ts
await dash.automations.emit("client.created", { client_id: client.id, plan: "weekly" },
  { idempotencyKey: `client-${client.id}-created` });

// app/api/automations/[action]/route.ts
import { verifyAutomationCall } from "dash4devs/server";
export async function POST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  const raw = await req.text();
  const call = await verifyAutomationCall(raw, req.headers.get("x-dash4devs-signature"), { action: (await params).action });
  if (!call) return new Response("Bad signature", { status: 401 });
  // refuse a call.id you have seen; run once per call.idempotency_key
  return Response.json({ ok: true });
}
```

What the client will and won't send, whatever key it holds:

- The key and a customer's token go only to papi (or a papi on `localhost`), over https. `dash._fetch`
  with another host, a protocol-relative URL, credentials in the URL or plain http refuses before
  anything is sent (`DashApiError` codes `foreign_host`, `insecure_url`).
- Ids are encoded into request paths, and a path with `.` or `..` segments (encoded ones included)
  is refused (`invalid_path`), so an id taken from a URL or a form can never move a secret-key call
  to another route.
- Secret-key admin reads (`/api/storefront/admin/...`) are never put in Next's Data Cache.
- papi refuses a secret key sent by a browser (`secret_key_in_browser`) and holds each key to its
  scope: a `read` key may only read.

## Reliability

- Every request has a timeout (`timeoutMs`, default 15000; 0 disables).
- GET/HEAD requests are retried (`retries`, default 2) on network errors, timeouts and
  408/425/429/502/503/504, with backoff and `Retry-After` (capped at 5 s). Writes are never
  retried. A 503 whose body says `"available": false` (papi's not-yet-enabled routes) is final.
- One error type: `DashApiError` (an `Error`, so v1 code keeps working) with `message`, `status`,
  `details` (the parsed body, as v1), plus `code` (`body.error`, or `network_error`, `timeout`,
  `aborted`, `invalid_response`), `fields` (422 validation), `method`, `url` (no query string),
  `requestId` and `retryable`. A proxy's HTML error page is a `DashApiError`, not a `SyntaxError`.
- A locked organization's site sends its visitors to https://dashfordevs.com. Every answer is
  checked, errors included (papi's `X-DFD-Org-Locked: 1` header, or `organization.is_locked` in the
  ping). It happens in the browser: a client made there also asks once when the page loads.
- Server-side Next.js caching is unchanged from v1: anonymous GETs in production builds use the
  Data Cache with `revalidate: DASH4DEVS_REVALIDATE || 60` and tag `dash4devs`.

```ts
import { DashApiError } from "dash4devs";
try {
  await dash.products.getCore(slug);
} catch (e) {
  if (e instanceof DashApiError && e.status === 404) notFound();
  throw e;
}
```

## Privacy (on by default)

DashForDevs stores sell prescriptions and peptides; a person plus a product is protected health
information. v2 makes the SDK's own traffic safe without any code change:

- **Payment processors never see products.** `checkout.complete({ payment_token })`,
  `payment.charge()` and `payment.authorize()` send line items as `Item 1`, `Item 2`... with opaque
  ids, quantities and prices; product names, size labels and descriptions are removed, and a free-text
  `description` is dropped unless it is just `Order #1234`. (The API forwards these to Authorize.net.)
  Google Pay sheet rows other than Subtotal/Shipping/Tax/Discount become `Item N`.
- **First-party analytics is de-identified** (`dash.insights`, `dash.tracking.trackVisit`): opaque
  visitor/session ids, URL paths without query strings (id-like segments become `:id`), referrer
  domains, device class. Never a customer id, page title, click text or free-form properties. This
  is what the DashForDevs analytics service keeps anyway. `new DashClient({ analytics: "legacy" })`
  restores v1's full payloads and warns once.
- **PostHog** session recordings mask every input and never record API request/response bodies or
  headers; person fields (email, name, phone, address...) are stripped from properties sent to PostHog.
- Third-party pixels the store calls directly (`tracking.fbq*`, `tracking.tm*`, `marketing.*` for
  Klaviyo) still receive what the store passes them. On health catalogs, only send product names to
  vendors that are covered by a BAA.

## Customer accounts: consents and order forms

A sign-up form's checkboxes travel with the code. Send the same fields to both calls: `requestOTP` records
them only when it creates the account, `verifyOTP` for any account once the code is right.

```ts
import { DashApiError, type SignupConsent } from "dash4devs";

const consent: SignupConsent = {
  accepted_terms: true, terms_version: "2026-12", privacy_version: "2026-12",
  acknowledged_privacy_notice: true, privacy_notice_version: "npp-1.0", // the Notice of Privacy Practices
  source: "signup",
};
try {
  await dash.auth.requestOTP(email, { accepts_marketing, ...consent });
  await dash.auth.verifyOTP(email, code, consent); // or verifyOTP({ email, code, ...consent })
} catch (e) {
  if (e instanceof DashApiError && e.code === "privacy_notice_required") showError(e.message);
  else throw e;
}
```

- Every field is optional and only what is given is sent (a flag when `true`, a label when not empty), so calls
  without them are unchanged. Version labels: up to 32 characters of `A-Z a-z 0-9 . _ : -`.
- An organization with HIPAA on refuses to create an account without `acknowledged_privacy_notice: true`:
  `DashApiError` 400, `code` `privacy_notice_required`, `message` the server's sentence for the customer
  (`details` is the whole body).
- `useAuth()`: `requestOTP(email, options?)` and `loginWithOTP(email, code, consent?)` forward them.
- `customer.consents` (`dash.auth.getProfile()`, `useAuth().customer`) answers what was agreed to and when:
  `terms`, `privacy_notice` and `marketing` (type `CustomerConsents`).
- Each order of `dash.auth.getOrders()` and `getOrder(id)` has `approval_status` (`"pending"`, `"approved"`,
  `"declined"` or `null`) and `forms` (type `OrderForm`): the forms its products need a provider to review and
  whether this customer already sent each one (`submitted: null` = it could not be checked).
- `dash.auth.getFormResponse(slug)` reads back what the signed-in customer sent on a form, for their own
  records: `{ form, response: { id, created_at, answers, signatures } }` (type `FormResponseGetResponse`).
  `form` is the form as it is now (title and fields, to label the answers), `answers` is field name -> answer,
  and each of `signatures` is `{ field_name, value }` (a typed name or the pad's `data:image/png` URL). Always
  the customer's own latest response: 404 `no_response` when they have not sent it, 503 for an organization
  with HIPAA on.

## Payments

`dash.payment.load()` reads the store's active processor and loads only its library. Every processor
ends in a token you pass to `dash.payment.charge({ token, descriptor, amount })`; card details never
reach your site or DashForDevs.

- **Authorize.net**: your own card inputs, then `tokenize({ cardNumber, expDate, cvv })`.
- **Stripe** (the store's own keys): `mountCard({ number, expiry, cvc }, { style })` puts three card
  fields in your layout, then `tokenize(billing)`.
- **Tyche Pay** (high-risk stores): the same as Stripe, `mountCard()` then `tokenize(billing)`. Pass the descriptor
  along with the token: it carries the brand, last four and expiry that saved cards show. Tyche Pay only charges
  and refunds, so `authorize()`, `capture()` and `void()` are refused.
- **Dash Pay** (`isDashPay`): payments on the store's own Stripe account, run by DashForDevs.
  `mountCard()` works as for Stripe, or use the options below. `amount` is always the order total in
  dollars, the same number you charge.

```ts
await dash.payment.load();
if (dash.payment.isDashPay) {
  dash.payment.mountPaymentElement("#pay", { amount: 49.99 }, (s) => setReady(s.complete));
  // on Pay: const { token, descriptor } = await dash.payment.tokenize({ name, email, zip });

  if (dash.payment.supportsExpressCheckout) {
    dash.payment.mountExpressCheckout("#express", { amount: 49.99 }, {
      onReady: (methods) => setShowExpress(!!methods), // { applePay, googlePay, link } or null
      onToken: async ({ token, descriptor, billing }) => {
        await dash.payment.charge({ token, descriptor, amount: 49.99 }); // throw to fail the wallet sheet
      },
    });
  }
  // cart changed: dash.payment.updateAmount(newTotal);
}
```

The Payment Element and the express buttons share one set of Stripe fields, so `updateAmount()` moves
both. Stripe only ever learns amounts, never what was bought.

## Entry points

| Import | Contents |
|---|---|
| `dash4devs` | `DashClient` (default export too), `createRevalidateHandler`, every module class, processor classes, `DashApiError`, `API_TARGETS`, `resolveApiBase`, all v1 types |
| `dash4devs/react` | `DashProvider`, `useDash`, `CartProvider`, `useCart`, `AuthProvider`, `useAuth`, `DashImage`, `SignaturePad`, `useDashForm`, `MaintenancePage` |
| `dash4devs/react/DashImage` | `DashImage` (and the React types) |
| `dash4devs/utils` | price, loyalty and bulk-discount helpers; `cdnImageUrl` |
| `dash4devs/storage` | `storage`, `cookies`, `createStorage`, `StorageManager` |
| `dash4devs/security` | `consoleWarningScript`, `printConsoleWarning`, `assertServerOnlyKey`, `maskKey` |
| `dash4devs/server` | server only: `createServerClient` (the secret key from `DFD_SECRET_KEY` / `DEVDASH_SECRET_KEY`), `DashClient`, `assertServerOnlyKey`, `verifyTurnstile`, `automations` (emit, declare, manifest), `verifyAutomationCall`, `verifyAutomationSignature`; a browser bundle gets a stub that throws |
| `dash4devs/dashboards` | a client dashboard's sign-in: `createDashboardAuth` (server: login, callback, logout, session, accessToken), `EnterScreen`, `safeLocalPath` |
| `dash4devs/processors` | `AuthorizeNetCSR`, `GooglePayCSR`, `QuickBooksCSR`, `StripeCSR`, `TychePayCSR`, `DashPayCSR` |
| `dash4devs/styles/raw-html.css` | styles for API-rendered HTML |
| `dash4devs/next` | Tag Manager for Next.js App Router: `DashHeadTags`, `DashBodyTags`, `DashTagScripts`, `dashVerification`, `dashTagsCsp`, `dashTagsRevalidate`, `loadDashTags` (needs `next`) |

The package ships compiled ES modules with `"use client"` on the client components, so
`transpilePackages: ["dash4devs"]` is no longer required (keeping it is harmless). Everything is
SSR-safe: every browser API is guarded, so server components and route handlers can import any
entry point (verified with a Next.js 16 App Router build that server-renders `DashClient`,
`DashImage` and `DashProvider`).

### Images

`<DashImage>` renders absolute URLs exactly as v1. Media from the rebuilt services may come as
CDN-relative paths (`/content/...`); those resolve against `https://cdn.dashfordevs.com`
(`cdnImageUrl()` does the same for your own markup). If you also use `next/image`, allow both hosts:

```js
images: { remotePatterns: [
  { protocol: "https", hostname: "cdn.dashfordevs.com" },
  { protocol: "https", hostname: "dashfordevs.nyc3.cdn.digitaloceanspaces.com" },
] }
```

## Real estate

For an organization of the Real Estate type: what its brokerage published in the dashboard, with the site's public key.

```ts
const { results, pins, bounds, filters } = await dash.realEstate.search({
  area: ["edgewater", "brickell"], offer: "sale", beds_min: 2, price_max_cents: 150000000,
  bbox: { west: -80.21, south: 25.75, east: -80.12, north: 25.82 },   // the map's box
});
const building = await dash.realEstate.buildings.get("five-park-miami-beach");
const home = await dash.realEstate.buildings.home("five-park-miami-beach", "1802");
// also: buildings.list, listings.list/get, neighborhoods.list/get, land.list/get, agents.list/get, brokerage()

await dash.realEstate.sendInquiry({ name, email, message, listing: home.slug, turnstile_token });
await dash.realEstate.requestTour({ name, email, building: building.slug, mode: "video", preferred_times });
await dash.realEstate.createAlert({ name, email, consent: true, consent_text, filters });   // the search's own filters
await dash.realEstate.stopAlerts(token);                                                    // the link in an alert email
```

- **`null` is "not confirmed", not zero:** show "Ask For Pricing" or leave the line out. `checked` holds the date and
  the source of each fact shown.
- Money is whole cents. Label a picture whose `kind` is `rendering` "Artist's rendering", and print a home's
  `listing_firm` when it has one.
- Send the forms from the browser, so the lead keeps the visitor's own address. The Turnstile token is checked once, by
  DashForDevs, against the widget whose secret the organization saved as `TURNSTILE_SECRET_KEY`; `turnstileSecret`
  is not used here.
- `consent: true` only when the visitor ticked the box, with `consent_text` the exact words beside it.
- Errors are `DashApiError` with papi's code: `validation_error` (`err.details.fields`), `captcha_required`,
  `captcha_failed`, `not_found`, `lead_unavailable` (nothing was saved: ask them to try again).

## Tag Manager

An organization adds its head tags (Google Analytics 4, Meta Pixel, site verification, its own
snippets) in [tagmanager.dashfordevs.com](https://tagmanager.dashfordevs.com) and publishes them. The
site renders the published tags on the server, from `dash4devs/next` (`next` is an optional peer
dependency; nothing else in the SDK imports it). Tag Manager is opening gradually: until it is open
to every organization, its secret-key calls answer `403` with `code: "coming_soon"`
(`isComingSoonError(err)`); the public read (`tags.load()`) always answers.

```tsx
// app/layout.tsx
import { DashClient } from "dash4devs";
import { DashHeadTags, DashBodyTags, dashVerification } from "dash4devs/next";

// The layout runs on the server: use the secret key. papi refuses a public key that sends no Origin
// (403 origin_not_allowed), and a server request has none, so a pk_ key here renders no tags.
const dash = new DashClient({ apiKey: process.env.DEVDASH_SECRET_KEY! });

export async function generateMetadata() {
  return { verification: await dashVerification(dash) };   // Google, Yandex, other: { name: content }
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head><DashHeadTags dash={dash} verification={false} /></head>
      <body>
        <DashBodyTags dash={dash} placement="start" />
        {children}
        <DashBodyTags dash={dash} placement="end" />
      </body>
    </html>
  );
}
```

- **What renders.** Tags are parsed when they are saved, so a site only ever renders `<meta>`,
  `<link>`, `<script src="https://...">`, inline `<script>`, `<style>` and, in the body, `<noscript>`
  with `<img>` pixels. Anything else is dropped. Every tag is in the HTML the server sends. Scripts
  published as "after interactive" or "lazy" never block the first paint: one with a `src` is a
  `<script defer>`, inline code and idle scripts are held as `<script type="text/plain"
  data-dash-load>` and a small inline loader (`#dash-tags-loader`, allowed by `dashTagsCsp`) runs them
  as real scripts once the page is parsed (after interactive) or idle (lazy).
- **Never breaks the page.** Every load goes through Next's Data Cache (`tags: ["dash-tags"]`, 5
  minutes). If it fails, the components render nothing and log one warning.
- **Scope.** Layouts do not know the path, so pass `scope="authenticated"` to the components in your
  account route group (default `public`). `container` and `host` pick a container when an organization
  has more than one. In a HIPAA organization only verification metas and attested first-party code
  are ever served.
- **Verification.** Either let `<DashHeadTags>` render the verification metas, or use
  `dashVerification(dash)` in `generateMetadata` and pass `verification={false}` (not both).
- **Nonce.** `<DashHeadTags nonce={nonce}>` stamps every script and style. Static sites use hashes:
  `dashTagsCsp(dash)` answers `{ "script-src", "style-src", "connect-src", "img-src", "frame-src" }`
  (origins plus `'sha256-...'` hashes) to merge into the site's policy.
- **Publish refreshes the site.** Set the container's revalidate URL to a route of your site and keep
  its secret (shown once in Tag Manager) in an environment variable:

  ```ts
  // app/api/dash-tags/route.ts
  import { dashTagsRevalidate } from "dash4devs/next";
  export const POST = dashTagsRevalidate(process.env.DASH_TAGS_SECRET);
  ```

  It checks `X-Dash-Timestamp` and `X-Dash-Signature` (HMAC-SHA256 of `timestamp.body`, 5-minute
  window) and calls `revalidateTag("dash-tags")`.
- **Tags and `dash.tracking`.** Tag Manager loads vendor snippets; `dash.tracking` sends events. When
  Meta Pixel is a published tag, `dash.tracking.fbqPurchase(...)` and the other `fbq*` helpers call the
  `fbq` it loaded (they do nothing when no pixel is on the page). PostHog and ThoughtMetric set up in
  the dashboard's analytics integrations are loaded by `dash.tracking.init()`: do not also publish them
  as tags, or they load twice.

Plain data, anywhere (public key): `await dash.tagmanager.tags.load({ scope, container, host, env })`
answers `{ version, container, hipaa, head, bodyStart, bodyEnd, verification, consent, csp }`.

With the secret key, server-side, the same calls the Tag Manager app makes:

```ts
const tm = dash.tagmanager;
await tm.vendors.list();                                    // { vendors }
await tm.containers.list();                                 // { containers }; get(id), create({ name, domains }), update(id, patch), delete(id)
await tm.tags.create({ container, name: "GA4", kind: "template", vendor: "ga4", params: { measurement_id: "G-XXXX" }, placement: "head" });
await tm.tags.list({ container });                          // get({ container, id }), update({ container, id }, patch), delete({ container, id })
await tm.publish({ container, notes: "GA4" });              // { version, csp, warnings, revalidate }
await tm.versions.list({ container });
await tm.versions.rollback({ container, number: 2 });       // publishes a new version with version 2's tags
```

Errors are `DashApiError` with the server's code: `coming_soon`, `parse_error` (`err.details.errors`
lists each line), `step_up_required` (publishing for a HIPAA organization needs the Tag Manager app).

## CLI

`dash4devs init | build | deploy | status`, unchanged. The API host follows
`NEXT_PUBLIC_DEVDASH_API_URL`, `DASH4DEVS_API_URL`, then `DASH4DEVS_TARGET` (`production` | `papi`),
then production. `build` still degrades to a plain `next build` when the CDN upload cannot run.
`NEXT_PUBLIC_DFD_WEBSITE` names the website being built when the organization runs several (above).

PostHog is loaded with `import("posthog-js")` exactly as in v1. Turbopack (Next 16's default)
builds without `posthog-js` installed; webpack builds (Next 14/15) need `npm i posthog-js` or
`resolve.alias["posthog-js"] = false`.

## Development

```bash
npm ci
npm run build        # tsc -> dist/
npm test             # 846 tests: v1 vs v2 differential, contract fixtures, browser, React, CLI, surface
npm run test:types   # compile-time: v2 assignable to every v1 declaration + storefront usage
npm run lint
npm run surface      # human-readable public-surface diff v1 -> v2
npm run fixtures:capture -- --key-from <file> --expect-org "Lost THC"   # read-only GETs to production
npm run papi:diff -- --key-from <file>                                    # papi vs production shapes
```

`test/v1-snapshot` is a read-only copy of dash4devs 0.1.23-alpha used only by the tests.

## Package name and version

The name and version live only in `package.json` (`npm run sync-version` writes `src/version.ts`,
used by the startup banner, the "Powered by" badge, the CLI and `dash4devs init`). Renaming the
package is that one line; stores can then install it under the old import name with an npm alias
(`"dash4devs": "npm:<new-name>@^0.2.0"`), which `dash4devs init` does automatically.

## License

MIT - CodeCraft Studios (John Molina).
