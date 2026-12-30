# Changelog

## 0.8.0 (2026-12-30)

Sign-up consents, and the forms an order is waiting for. Nothing changes for a site that does not use them.

- `dash.auth.requestOTP(email, options)` and `dash.auth.verifyOTP()` send the customer's agreements:
  `accepted_terms`, `terms_version`, `privacy_version`, `acknowledged_privacy_notice` (the organization's
  Notice of Privacy Practices), `privacy_notice_version` and `source` (type `SignupConsent`). On `verifyOTP`
  they are a third argument, `verifyOTP(email, code, consent)`, or go beside the others,
  `verifyOTP({ email, code, ...consent })`. Send the same ones to both calls: `requestOTP` records them only when
  it creates the account, `verifyOTP` for any account once the code is right.
- Only what is given is sent (a flag when `true`, a label when not empty): `requestOTP(email)`,
  `requestOTP(email, { accepts_marketing, captcha_token })`, `verifyOTP(email, code)` and
  `verifyOTP({ email, code })` send exactly what 0.7.1 sent.
- An organization with HIPAA on refuses to create an account without `acknowledged_privacy_notice: true`: a
  `DashApiError` 400 with `code` `privacy_notice_required` and, in `message`, the server's sentence to show the
  customer (`details` is the whole body).
- `useAuth()`: `requestOTP(email, options?)` and `loginWithOTP(email, code, consent?)` forward them;
  `requestOTP` forwards `accepts_marketing` and `captcha_token` too, which it used to drop.
- `customer.consents` (type `CustomerConsents`): `terms`, `privacy_notice` and `marketing`, each with what was
  agreed to and when. On `dash.auth.getProfile()` and on `useAuth().customer`.
- Orders of `dash.auth.getOrders()` and `getOrder(id)`: `approval_status` (`"pending"`, `"approved"`,
  `"declined"` or `null`) and `forms` (type `OrderForm`), the forms the order's products need a provider to
  review and whether this customer already sent each one (`submitted: null` = it could not be checked).
- `dash.auth.getFormResponse(slug)`: what the signed-in customer sent on a form, for their own records
  (`GET /api/storefront/forms/<slug>/response`): `{ form, response: { id, created_at, answers, signatures } }`,
  types `FormResponseGetResponse`, `FormResponseRecord` and `FormResponseSignature`. Their own latest response
  only; 404 `no_response` when there is none, 503 for an organization with HIPAA on.
- Types: `SignupConsent`, `RequestOTPOptions`, `CustomerConsents` and `OrderForm` are exported from `dash4devs`.

## 0.7.1 (2026-12-28)

A locked organization's site sends its visitors to https://dashfordevs.com (it was codecraftstudios.net).

- Every answer from DashForDevs is checked, errors included, not only the ping on page load: papi says it with the
  `X-DFD-Org-Locked: 1` header. File uploads, analytics and `checkHealth()` are checked too.
- `checkHealth().locked` is also true when only the header says it.
- Nothing changes for an organization that is not locked.

## 0.7.0 (2026-12-26)

Several websites in one organization ("Publish to"): each blog post, page group, page and legal document goes to
the websites chosen for it, and each site asks for its own.

- `new DashClient({ apiKey, website: "asiroservices.com" })`: the site's domain (`www.` and case do not matter) or
  its website id. Default `process.env.NEXT_PUBLIC_DFD_WEBSITE`; `website: ""` or `null` turns the variable off.
  `dash.website` reads it back.
- Sent as `?website=` on `dash.blog.*`, `dash.seo.blogPost`, `dash.pageGroups`, `dash.pageGroup(slug)`,
  `dash.contentTypes`, `dash.legal` and `dash.sitemap`, and on nothing else. Those reads then answer only what is
  published there. A name papi does not know is a `DashApiError` 400, code `unknown_website`.
- Without a website every request is exactly what 0.6.0 sent. An organization that has websites then answers for
  its default one; an organization with none ignores the option.
- `dash4devs build` and `deploy` send the same variable on every asset CDN call, so each website's files and active
  deploy are kept apart: two sites of one organization no longer overwrite each other's `public/` files. It is read
  where `next build` reads it: the environment, then `.env.production.local`, `.env.local`, `.env.production`,
  `.env`. Without it nothing changes.
- `dash4devs status` works again: it read fields papi does not answer and stopped with an error. It shows the
  active deploy and the asset prefix (of this website, when there is one).
- Types: `website_ids` on `dash.admin`'s page groups and items. `group` and `itemSlug` may be ids, which is how to
  name a row when two websites each have one with that slug.

## 0.6.0 (2026-12-25)

Real estate. 0.5.0 was held for the `website` option, which came out as 0.7.0.

- `dash.realEstate`, a brokerage's public side (papi `/api/storefront/realestate/...`, the site's public key):
  `buildings.list/get/home`, `listings.list/get`, `neighborhoods.list/get`, `land.list/get`, `agents.list/get`,
  `brokerage()` and `search()` (cards and map pins for the same filters in one answer), then `sendInquiry()`,
  `requestTour()`, `createAlert()` and `stopAlerts()`. Every answer and input is typed. `null` means "not confirmed".
  The forms wait up to 30 seconds and are never sent twice.

## 0.4.6 (2026-12-22, needs a tag)

- Tyche Pay (processor slug `tyche-pay`), a card processor for high-risk stores. `dash.payment.load()`,
  `mountCard()` and `tokenize(billing)` work exactly as for Stripe, so a checkout that already uses
  `usesCardElements` needs no change. The token's descriptor also carries the card's brand, last four and expiry
  (never the number or CVC); pass it on with the token. `authorize()`, `capture()` and `void()` are refused:
  Tyche Pay only charges and refunds.
- `TychePayCSR` and `TychePayConfig` are exported from `dash4devs` and `dash4devs/processors`.

## 0.4.5 (2026-12-19, needs a tag)

Client dashboards and DashForDevs automations, both ways (`dash4devs/server`):

- `createServerClient().automations`: `emit(event, data, { idempotencyKey, dashboard?, occurredAt? })` sends one
  of the dashboard's own events (`client.created`, `visit.missed` ...) to papi
  (`POST /automations/v1/dashboard-events`, the organization's secret key, an `Idempotency-Key`); every flow on
  that trigger starts (answer `{id, trigger_type, runs, duplicate}`). `declare({events, actions})` and
  `manifest()` tell automations, and read back, what the dashboard sends and the actions it answers. The
  dashboard is `DASHBOARD_ID` unless given. A HIPAA organization sends ids only (`422`, code
  `phi_not_allowed`, `details.fields`).
- `verifyAutomationSignature(rawBody, header, { secret? })` and `verifyAutomationCall(rawBody, header,
  { action })`: check a Call Dashboard request on the dashboard's own backend: `X-Dash4Devs-Signature`
  (`t=<unix>,v1=<HMAC-SHA256(secret, "<t>.<body>")>`, at most five minutes old, compared in constant time) with
  `DFD_AUTOMATIONS_SECRET`, and that the signed body is for this action, `DASHBOARD_ID` and `DFD_ORG_ID`.
  WebCrypto only, so it runs on Node and edge runtimes.
- `createServerClient()` is typed `ServerDashClient` (a `DashClient` with `automations`).

## 0.4.4 (2026-12-19, needs a tag)

Security hardening for server-side and admin use (client dashboards and backends now call papi with the
organization's secret key):

- The key, and a signed-in customer's token, only ever go to papi (or a papi on `localhost`) over https.
  `dash._fetch` refuses another host, a protocol-relative URL, credentials in the URL and plain http before
  anything is sent (`DashApiError` codes `foreign_host`, `insecure_url`). `https://api.dashfordevs.com`, which
  older storefronts still name in their own `_fetch` calls, is still allowed.
- Ids are encoded into request paths (`dash.admin.*`, customer orders and addresses, subscriptions, carts,
  affiliate product requests, the portal's `appointments(when)`), and a request path with `.` or `..` segments,
  encoded ones included, is refused (`invalid_path`). Before, an id taken from a URL (`"../../customers"`) could
  move a secret-key call to another admin route.
- Secret-key admin reads (`/api/storefront/admin/...`) are never put in Next's shared Data Cache in production
  builds; catalog reads keep their 60-second cache.
- New `dash4devs/server` entry: `createServerClient()` builds the secret-key client from `DFD_SECRET_KEY` (or
  `DEVDASH_SECRET_KEY`, `DASH4DEVS_SECRET_KEY`) and refuses a browser, a missing key and a `pk_` key. A bundle
  built for a browser gets a stub that throws when it loads (the `browser` export condition; `react-server`,
  `edge-light`, `worker` and `node` get the real entry).
- `createRevalidateHandler` compares its secret without stopping at the first difference, takes only strings and
  at most 200 paths and 200 tags per call.
- `dash4devs/dashboards`: several dashboards on one host (`dashboards.dashfordevs.com/<slug>/`, Next `basePath`).
  The base path comes from `APP_BASE_URL`'s path (or `DASHBOARD_BASE_PATH`, or the `basePath` option); under one,
  every cookie is `Path=/<slug>` with the `__Secure-` prefix (the session too: `__Secure-dfd_dash_session`), so a
  dashboard never receives or overwrites another's sign-in, and every redirect (after sign-in, the Enter screen,
  sign-out's return) stays under it. At a host's root nothing changes (`__Host-` sign-in cookies,
  `dfd_dash_session`, `Path=/`). `EnterScreen` takes `basePath`.
- `dash4devs/dashboards`: the ID token from the token endpoint is checked for issuer (`OIDC_ISSUER`), audience
  (the client id) and expiry; one minted for another client or expired fails sign-in (`exchange_failed`).
- Dev only: vitest 2.1.9 (its API server advisory) and `npm audit fix` for cross-spawn, semver and ws. Nothing
  the package ships depends on them (`npm audit --omit=dev`: 0).

Also in this version:

- `dash.portal`: a med spa's client portal on the practice's own site (papi `/api/storefront/portal/...`). With
  the client signed in through `dash.auth`: `home()`, `services()`, `availability(serviceId, date)`,
  `appointments(when)`, `book({service_id, start})` (the deposit comes from the card on file),
  `reschedule(id, start)`, `cancel(id)` (the deposit goes back), `documents()`, `openDocument(doc)` (a fresh
  signing or form link), `wallet()`, `cards()`, `receipts()`, `receipt(id)`, `quoteOrder(items)` and
  `placeOrder(items)`. A product that needs a provider's approval comes back with `needs_provider_approval` and a
  plain `notice` to show before ordering. The practice switches the portal on in its dashboard; until then calls
  answer `403 portal_unavailable`. No card form and no payment script: deposits and orders use a card on file.
  Keep portal pages `noindex` with no third-party scripts (a HIPAA practice's receipts name no item).

## 0.4.3 (2026-12-15)

- `dash.admin.sendEmail` sends from **shared** addresses (info@, orders@, support@, the organization's free
  address...). A person's own address answers `403` with code `personal_mailbox_api_disabled` until its owner turns
  on Allow API Access in DashForDevs Emails (Mailboxes, the address, API Access); `listMailboxes()` marks each
  address with `shared` and `api_access`. `PERSONAL_MAILBOX_API_DISABLED` and
  `isPersonalMailboxApiDisabledError(err)` are exported.
- `sendEmail` errors carry the emails service's own code as `DashApiError.code` (`invalid`, `suppressed`,
  `permission_denied`, `template_missing`...) instead of its sentence; the sentence is still the message.

## 0.4.2 (2026-12-15)

- Tag Manager tags are in the HTML the server sends, every one of them. `<DashHeadTags>` and `<DashBodyTags>`
  rendered scripts published as "After the Page Is Interactive" or "When the Browser Is Idle" through
  `next/script`, which puts nothing in the server HTML for those strategies (the stub the tests used did), so a
  custom inline tag such as `<script>alert(1)</script>` never reached the page source. Now an after-interactive
  script with a `src` is a real `<script defer src>`, and inline code and idle scripts are held in place as
  `<script type="text/plain" data-dash-load="after_interactive|lazy">` and run by a small inline loader
  (`DASH_TAGS_LOADER_JS`, `<script id="dash-tags-loader">`, once per page) when the document is parsed or the
  browser is idle. The loader makes real `<script>` elements (code set through innerHTML never runs), keeps the
  tag's attributes and nonce, and runs top-level code in the global scope as a plain `<script>` would.
  `dashTagsCsp()` adds the loader's `'sha256-...'` to `script-src` when a page needs it. New exports:
  `renderTagNodesSSR`, `renderDeferredTagNode`, `renderTagsLoader`, `DASH_TAGS_LOADER_JS`. `renderTagNodes`
  and `DashTagScripts` are unchanged for sites that render nodes themselves.

- Tag Manager (tagmanager.dashfordevs.com). `dash.tagmanager.tags.load({ scope, container, host, env })` reads the
  site's published tags with the public key (papi `tags/published`): `{ version, container, hipaa, head, bodyStart,
  bodyEnd, verification, consent, csp }`. With the secret key: `vendors.list()`, `containers.list/get/create/update/
  delete`, `tags.list/get/create/update/delete`, `publish({ container, notes })`, `versions.list({ container })`,
  `versions.rollback({ container, number })` (papi `admin/tags/...`). The server's `code` (`coming_soon`,
  `parse_error`, `step_up_required`) is the `DashApiError`'s `code`; `COMING_SOON` and `isComingSoonError(err)` are
  exported, and so are the types (`TagNode`, `TagPayload`, `TagContainer`, `Tag`, `TagVersion`, `TagVendor`...).
- New entry `dash4devs/next` (`next` is an optional peer dependency): `<DashHeadTags>` and `<DashBodyTags>` (async
  Server Components; Next's Data Cache under `dash-tags`, 5 minutes; render nothing when the load fails),
  `DashTagScripts` (client-only after-interactive and lazy scripts through `next/script`), `dashVerification(dash)` for
  `generateMetadata`, `dashTagsCsp(dash)` (origins and inline hashes per CSP directive) and
  `dashTagsRevalidate(secret)` (the signed route publish calls; 300-second window; `revalidateTag("dash-tags")`).
  Only the contract's elements render: meta, link, https script, inline script, style, and `<noscript>` `<img>`
  pixels in the body.
- `dash._fetch(url, { next })` outside production builds no longer adds `cache: "no-store"` next to the caller's own
  `next` options (Next warns when a fetch has both).

- Dash Pay (processor slug `dash-pay`): payments on the store's own Stripe account through DashForDevs. Stripe.js
  starts with the store's connected account (`client_config.stripe_account`) and Link is on. New on
  `dash.payment`: `mountPaymentElement(target, { amount, currency?, appearance?, fonts?, layout?, fields?,
  wallets? }, onChange?)` (card and Link in one element; `tokenize(billing)` returns its PaymentMethod),
  `mountExpressCheckout(target, { amount, buttonType?, buttonTheme?, buttonHeight?, layout?, emailRequired?,
  phoneNumberRequired?, billingAddressRequired? }, { onToken, onReady?, onCancel?, onError? })` (Apple Pay, Google
  Pay and Link buttons; a throwing `onToken` marks the wallet payment failed), `updateAmount(amount)`, and the
  getters `isDashPay`, `supportsExpressCheckout`, `linkEnabled`, `expressCheckoutMethods`. `amount` is dollars, as
  for `charge()`. `mountCard()` and `usesCardElements` cover Dash Pay too. `DashPayCSR` is exported from
  `dash4devs` and `dash4devs/processors`. Stores on their own Stripe keys are unchanged (Link stays off).

## 0.4.1 (2026-12-15)

- Thread admin methods (`dash.admin` email threads with the secret key) reach the built routes: shared
  mailboxes, HIPAA organizations get metadata only. They no longer answer 501.
- `dash.paymentMethods.remove(id)` on the customer's only saved card throws `LastPaymentMethodError` (payments
  answers `409 last_payment_method`, "Add another card before removing this one."). It is still a `DashApiError`;
  `isLastPaymentMethodError(err)` and `LAST_PAYMENT_METHOD` are exported.

## 0.4.0 (2026-12-14)

- Calendar: `dash.calendar.getFreeSlots({ date | month | from/to, duration, step, minNotice })` answers the times
  a customer can book: business hours, minus days off, minus what is booked (unless the calendar allows
  overlapping), minus what has started. Times are the calendar's wall-clock time, the form `book()` takes.
  `getAvailability(month)` is unchanged and still answers the times already **booked** (the API's name);
  `getBookedSlots(month)` is the same call under an honest name.
- `dash.paymentMethods.remove(id)` sends `DELETE`, the only method papi's route takes; it sent `POST` and got 405.
- `Product` declares `main_size` (`ProductMainSize`: `id`, `size_display`, `price`, `discounted_price`, `stock`,
  `image`), the size a product card adds to the cart. Sites no longer need to widen the type themselves.
- `dash.newsletter.subscribe({ email, firstName, source, sourceUrl, agreedToPrivacy, consentText })`: the store's
  email list (papi `customers/subscribe`). No Turnstile: that is for contact forms.
- `dash.checkout.saveProgress({ cartId, email, shipping })`: saves a guest's shipping step after `start()`, for the
  abandoned-checkout email (papi `checkout/progress`).
- Page groups with the secret key: `dash.admin.listPageGroups`, `createPageGroup`, `listPageItems`, `getPageItem`,
  `createPageItem`, `updatePageItem` (merges `custom_fields` and `metadata`), `deletePageItem`,
  `listPageItemImages`, `uploadPageItemImage`, `deletePageItemImage`, `listPageItemGallery`, `addPageItemGallery`.
  A `FormData` body passed to `dash._fetch` now goes out with its own multipart content type.
- Turnstile on contact forms is checked against the **site's own** widget. Create the server client with
  `turnstileSecret: process.env.TURNSTILE_SECRET_KEY` and pass `turnstile_token`: `contact.submit()` verifies it
  with Cloudflare, with the visitor's IP from `metadata.ip_address`, before anything is sent; a missing or bad
  token throws `DashApiError` 400 `captcha_failed`, and the token never reaches papi (which could only check the
  platform's widget). `{ turnstile: false }` skips it when your route already checked. `verifyTurnstile(token,
  { secret, ip })` from `dash4devs/security` does the check alone. `turnstileSecret` is refused in a browser.
  Without it nothing changes.
- `<AuthProvider>` follows the second sign-in step whenever the server asks for one (an organization with HIPAA on,
  or a customer who turned two-factor on; the SDK never asks on its own). `login()` answering `mfa_required` sets
  `mfaRequired` and `pendingEmail`, and `loginWithOTP(email, code)` finishes; `loginWithOTP` answering
  `password_setup_required` sets `passwordSetupRequired`, and `setPassword(password)` finishes and stores the
  session. Nothing is stored until the last step (it used to write `"undefined"` tokens and a missing customer).
- Expired access tokens are refreshed instead of signing the customer out. `dash.auth` calls made with the
  customer's token (profile, addresses, orders, restock requests, merge cart, set password) refresh once on a 401
  and try again; calls that meet an expired token together share one refresh. `dash.auth.onTokensChange(fn)`
  hears the new tokens, and `<AuthProvider>` stores them under the same keys as before, on load and mid-session.
  A refused refresh (session revoked or expired, or a HIPAA organization's idle limit, which a refresh does not
  reset) signs the customer out.
- Text: the README, MIGRATION.md, the CLI's `--help` and its README, the package description and the option
  docs name `papi.dashfordevs.com`, the only host the SDK has used since 0.3.0 (the old `api.dashfordevs.com` is
  retired). `--help` no longer lists `purge` and `rollback`, which are not commands; `dash4devs init` offers papi
  as the default API URL.

## 0.3.12 (2026-12-08)

- Forms: three new question types from forms.dashfordevs.com. `rating` draws 1 to `max` stars (default 5),
  `scale` the numbers `min` to `max` (default 0 to 10, with optional `min_label` / `max_label` beside them,
  for "how likely are you to recommend us"), and `time` a 24-hour time input. Rating and scale are a row of
  buttons acting as one radio group; style them through `[data-dash-group]`, `[data-dash-choice]` and
  `[data-selected]`. Their answer is a whole number. An older SDK draws a text box for them and papi still
  accepts the number typed there.

## 0.3.11 (2026-12-01)

- Stripe card fields (`dash.payment.mountCard()`) never show Stripe Link, Stripe's own saved-card button, in the
  card number field: the checkout is the store's own and saved cards live in DashForDevs. A new `showIcon` option
  (default `true`) hides Stripe's card-brand icon for a site that draws its own.
- Paused payments: when a store pauses payments in DashForDevs, papi refuses checkout (423 `payments_paused`).
  A shopper on a checkout page (a path with a `checkout` segment) is sent back to `/`; the error is still thrown
  for the site's own handling. `dash.paymentsPaused()` says whether the store is taking orders.
- `dash4devs create` and `dash4devs setup` write `"auto_update_sdk": true` in `dash4devs.config.json`.
  DashForDevs Cloud then updates a project to each new SDK version by itself: it changes the version on a
  branch, builds and deploys that, and moves `main` only if it passes. Set it to `false` to update by hand
  (or turn off "DashForDevs SDK" in the app's settings on cloud.dashfordevs.com). A missing key means true.
- Video visits on your own site (`dash.meetings`, `<DashVideoVisit>`): a guest - a clinic's patient, say -
  joins one of your organization's meetings on your website instead of following a dashfordevs.com link.
  `dash.meetings.preview(code, token)` shows the visit and the policies to agree to; `join(code, token,
  { name, consent: { privacy: true, terms: true, site_policies } })` takes a seat once the guest agreed to
  DashForDevs' privacy policy and terms and your own (kept with the seat); `roster()` and `leave()` follow.
  `token` is the meeting's guest-link token (the host's "Guest link" in Meet). Only your organization's
  meetings answer your key, and only while the host lets guests in. `<DashVideoVisit chime={ChimeSDK} />`
  does all of it: install `amazon-chime-sdk-js` (an optional peer dependency) and pass it in.

## 0.3.10 (2026-11-28)

- Sign-in for an organization with HIPAA on takes two steps, and the same methods do it. `dash.auth.login()`
  answers `{ mfa_required: true }` and a code goes to the customer's mailbox; `dash.auth.verifyOTP(email, code)`
  then signs them in (the SDK keeps the proof that the password was right and sends it along). The code alone is
  refused there with a `DashApiError` whose `code` is `password_required`.
- A first sign-in at such an organization: `requestOTP()`, then `verifyOTP()` answers
  `{ password_setup_required: true }`, then `dash.auth.setPassword(password)` finishes it and signs the customer in.
- `AuthTokenResponse` gains the optional `mfa_required`, `password_setup_required`, `email` and `message`. When one
  of the first two is set there are no tokens yet.
- Nothing changes for any other organization.

## 0.3.9 (2026-11-27)

- `<DashForm slug="...">` (dash4devs/react): a form built on forms.dashfordevs.com, drawn whole: every
  field's label, input, help and error, the button, and the message once it is sent. `onSubmit(answers)`
  runs just before sending (return false to stop), `onSuccess(result)` and `onError(error)` after.
  Layout only, no colours: style the `dash-form-*` class names or pass `classNames`.
- `useDashForm(slug, { onSubmit })`: the same say before sending, for a layout of your own.
- `dash.forms.get` / `dash.forms.submit` now answer on papi (`/api/storefront/forms/<slug>`): the
  published form's fields, and answers kept with the customer who sent them (a signed-in customer, or
  the one with the email the form asks for). A refusal is a `DashApiError` with `fields: {name: reason}`.
- A field whose `type` is `"heading"` is words between questions and takes no answer (`FormField.content`
  is its paragraph); `FormField.value` (a hidden field's value), `FormSchema.kind` / `.sign_in_required`.

## 0.3.8 (2026-11-27)

- `dash.chat` and `<DashChat>` (dash4devs/react): a signed-in customer's chat with the business: text,
  replies, reactions, stickers, and cards the business sends (reminder, bill to pay, link). Message HTML is
  sanitized by the server and again in the component; cards are structured data, never HTML.
- `dash.security()` and `<HipaaIdleGuard>`: for an organization with HIPAA on, a signed-in customer is
  signed out after inactivity (5 minutes, then a 10:00 warning). `AuthProvider` renders it for you.
- `PingResponse.security` (`hipaa`, `idle_minutes`, `countdown_minutes`).

## 0.3.6

### Changed
- `dash.admin.sendEmail(data, { idempotencyKey })` sends through the emails API (`POST /emails/v1/emails`)
  with the client's own `sk_` key in `X-API-Key`. One key, all services: emails API keys (`dfd_live_sk_`)
  no longer exist. `data` takes `from`, `to`, `subject`, `html`, `text`, `template` + `data` (one of the
  organization's email templates), `reply_to`, `cc`, `bcc`. It used to call a route that was never built.

### Added
- `dash.admin.getEmail(id)` (delivery status) and `dash.admin.listMailboxes()` (addresses the organization
  can send from). Types `SendEmailInput`, `SentEmail`.

## 0.3.4

### Fixed
- The "Powered by DashForDevs" strip is now always the last element of `<body>`, so it sits at the
  bottom of every page. It used to go after the last `<footer>`, which put it mid-page or at the top
  on sites whose last `<footer>` is not the page footer, and it never appeared on pages without one.
  It is put back if a framework re-render removes it.


### Added
- `dash4devs create [dir]`: log in, pick (or create) an organization, get keys, scaffold a project with
  options (site type, home page, site URL, database region, test/live keys, package manager, install,
  git). The scaffold's `dash4devs` dependency points at this repo's GitHub tag (it is not on npm).
  Flags: `--yes`, `--no-install`, `--no-git`.
- `dash4devs login` / `logout` / `whoami`: browser login with OAuth 2.0 authorization code + PKCE and a
  loopback redirect (`http://127.0.0.1:53682/callback`) against accounts' OIDC provider. Credentials in
  `~/.dash4devs/credentials.json` (0600; `DASH4DEVS_HOME` overrides).
- `dash4devs setup` (an existing folder -> `dash4devs.config.json`) and `dash4devs site` (show it), merged
  from the old `dash4devs-cli` prototype. `--version` prints the version.
- PREVIEW: until a public CLI client is registered in accounts (`DASH4DEVS_CLIENT_ID`) and the org-list /
  site / key endpoints exist, login uses a local sign-in page and orgs, databases and keys are samples.
  Preview keys are never written to `.env.local`.
- No new dependencies; the new commands are lazy-loaded, so `init`, `build`, `deploy`, `status` and
  `media` behave exactly as before.

## 0.3.3

### Fixed
- `<DashImage>` never serves a big screen less than the uploaded resolution. papi's variant ladder now
  ends at each original's own width (up to 3840); for images whose ladder stops short of a known
  `width`, the original file tops the srcset at that width.

## 0.3.1

### Fixed
- `<DashImage>` / `cdnImageUrl` sent a site's own `public/` files (`/images/logo.webp`, `/brand/x.svg`)
  to the CDN, where they do not exist (broken logos). A root-relative path now goes to the CDN only
  under one of its folders (`/content/`, `/inventory/`, `/media/`, `/sites/`, ...); anything else stays
  on the site.

## 0.3.0 (unreleased)

### Changed
- The SDK and the `dash4devs` CLI talk only to papi (`https://papi.dashfordevs.com`), the default.
  `target: "production"`, `DASH4DEVS_TARGET=production` and a base URL on the old host
  `api.dashfordevs.com` (what most stores have in `NEXT_PUBLIC_DEVDASH_API_URL`) all mean papi, so
  existing stores move with no code change. A localhost URL is kept, for a local papi; any other
  host is ignored with a warning. `API_TARGETS.production` is now papi's URL.
- `dash4devs build` clears a stale `NEXT_PUBLIC_ASSET_PREFIX` (a site moved from the old platform
  names its CDN in `.env.production`) when papi supplies none, so the build never points at a CDN
  that lacks its chunks. While papi offers no asset CDN (`/api/v1/cdn/*` answers 404), the build
  says so and finishes with the site serving its own assets.

### Added
- `<DashVideo>` (`dash4devs/react`, `dash4devs/react/DashVideo`): a `<video>` for organization
  videos (plays the tallest rendition within `maxHeight`, poster + blurred poster) and for the
  site's own sized videos. Hook-free, so it renders in Server Components.
- `dash4devs media` and `dash4devs/media`: size a site's own `media/` folder (WebP widths + LQIP
  for images, an H.264 MP4 at the drawn width for videos) into `public/_media`, with a manifest
  read by `createMedia(manifest)` -> `imageOf(key)` / `videoOf(key)`. `dash4devs build` runs it
  first when `media.config.mjs` exists. Encoders come from the site (`sharp`, `ffmpeg-static`).
- `<DashImage>` keeps site media paths (`/_media/...`) on the site instead of the org CDN.

## 0.2.0 (unreleased)

The second SDK: a drop-in replacement for 0.1.23-alpha that can talk to either API host.
Every export, entry point, client property, module method, argument and return shape of
0.1.23-alpha is kept (checked by `npm test`: a v1-vs-v2 differential suite over 250 calls on
both hosts, and a compile-time check that v2 satisfies every v1 declaration).

### Added
- Choose the API host: `target: "production" | "papi"`, `apiBase` (alias of `baseURL`), or the
  `DASH4DEVS_TARGET` / `DASH4DEVS_API_URL` environment variables (and their `NEXT_PUBLIC_` forms).
  Default stays `https://api.dashfordevs.com`. `dash.target` reports the host in use.
- Request timeouts (`timeoutMs`, default 15 s) and retries for GET/HEAD (`retries`, default 2) on
  network errors, timeouts and 408/425/429/502/503/504, honouring `Retry-After`. Writes are never
  retried; papi's deliberate 503 (`available: false`) is not retried.
- `DashApiError` for every failure (HTTP, network, timeout, non-JSON) with `status`, `details` (as
  v1), `code`, `fields`, `method`, `url` (no query string), `requestId`, `retryable`.
- `fetch` option (custom fetch for tests and polyfills).
- `dash4devs/processors` entry point; `dash4devs/styles/*` is now exported and published.
- `dash4devs/security`: `assertServerOnlyKey`, `findPublicSecretKeyVars`, `maskKey`, `isSecretKey`,
  `isPublicKey`. `dash4devs/utils`: `cdnImageUrl`, `isDashCdnUrl`.
- Root exports: `SDK_VERSION`, `PACKAGE_NAME`, `API_TARGETS`, `resolveApiBase`, `describeApiBase`,
  `maskLineItems`, `maskPaymentDescription`, `sanitizePaymentToken`, `templatePath`, `phiShapes`,
  `AdminModule`, `MediaModule`, `HtmlTemplatesModule`, `SubscriptionsModule`.
- Full TypeScript sources; declarations generated from them (v1's hand-written `.d.ts` had drifted
  from its runtime). v1's type names are all still exported.

### Changed (privacy, no API change)
- Payment processors never see products: line items in `checkout.complete({ payment_token })`,
  `payment.charge()` and `payment.authorize()` are sent as `Item N` with opaque ids, quantities and
  prices; names, size labels and descriptions are removed; a free-text payment `description` is
  dropped unless it is only an order/invoice reference. Google Pay sheet rows other than
  Subtotal/Shipping/Tax/Discount/Total are labelled `Item N`.
- First-party analytics (`insights`, `tracking.trackVisit`) sends de-identified payloads by default:
  no customer id, no query strings (paths templated), referrer domain only, no page titles, click
  text, element ids or free-form properties, no OS/screen size. `analytics: "legacy"` restores v1.
  Envelope keys, endpoints and localStorage keys are unchanged.
- PostHog session recording: all inputs masked, network bodies and headers never recorded (v1
  recorded API bodies and headers, including Bearer tokens and the API key), console log recording
  off. Person fields are stripped from properties sent to PostHog in the default mode.
- Debug/log lines no longer print customer ids; Google Pay debug logs no longer print addresses.

### Fixed
- Members v1's types declared but its runtime lacked now exist: `auth.accessToken`, `auth.setTokens`,
  `auth.clearTokens`, `auth.refresh`, positional `auth.verifyOTP(email, code)`, `blog.categories()`,
  `useAuth().register` (rejects with guidance: there is no password sign-up endpoint).
- `products.get(slug, options)` forwards `options` as query parameters, as its type promised.
- `CartProvider` called the cart module with arguments it does not take (`cart.add(productId, ...)`,
  `cart.get(cartId)`, `cart.update(cartId, ...)`), so add/update/remove failed; it now works.
- `useDashForm` now validates visible conditional fields client-side and shows the server's 422
  field errors (v1 skipped both).
- `DashImage` accepts a URL string for `image` at runtime, resolves CDN-relative paths against
  `https://cdn.dashfordevs.com`, and emits `fetchpriority` without React 18's unknown-prop warning.
- An empty 2xx body resolves to `{}`; an HTML error page (e.g. production's 500 on
  `/api/storefront/sitemap`, the unrouted `/api/storefront/forms/*`) is a `DashApiError` instead of a
  `SyntaxError`. A 422's `fields` is on the error (`error.fields`).
- `upload.file()` works where `XMLHttpRequest` does not exist (server, workers) via fetch.
- `getSessionId()` and analytics survive blocked storage (Safari private mode, sandboxed iframes).
- The CLI's `build` reported a stale SDK version (0.1.19-alpha); it now reports the package version.
- `dash4devs init` scaffolds depend on the published package instead of the GitHub repo.

### Compatibility notes
- ESM only, as before. Node 18+ (v1 also needed a global `fetch`).
- `posthog-js` is still imported lazily with a literal specifier: Turbopack builds without it
  installed, webpack builds need it installed or aliased to `false` (unchanged from v1).

## 0.1.23-alpha

Baseline: `Dash4Devs/dash4devs-sdk`, installed by storefronts from GitHub. Not published to npm.
