# Chargebee to HDFC SmartGateway Migration Guide

This guide covers a migration from Chargebee subscriptions to one-time annual payments through HDFC SmartGateway, with Memberstack continuing to provide sign-in and member records.

## Target Architecture

```mermaid
sequenceDiagram
    participant R as Reader (Framer)
    participant B as cc-sync backend
    participant D as Backend payment database
    participant H as HDFC SmartGateway
    participant M as Memberstack
    participant S as Sanity

    R->>B: POST checkout with Memberstack token
    B->>M: Verify token and member
    B->>D: Create pending order with server-owned price and term
    B->>H: Create payment session
    H-->>B: Hosted payment URL
    B-->>R: Hosted payment URL
    R->>H: Reader pays on hosted page
    H-->>R: Return to Framer
    H->>B: Payment notification, if supported/configured
    R->>B: Request payment confirmation
    B->>H: Query order status
    H-->>B: Current order status and amount
    B->>D: Record verified payment and grant entitlement once
    B-->>R: Payment/access status
    R->>B: GET article with Memberstack token
    B->>D: Check current entitlement
    B->>S: Read protected body using server token
    S-->>B: Article body
    B-->>R: Article body, only when authorized
```

HDFC is the payment processor. Memberstack is the identity provider and may display an expiry date. The backend database is the source of truth for orders and entitlement. Framer never decides whether a payment succeeded or what amount/term was purchased.

This design supports manual renewal. It does not provide automatic renewal, payment retries, dunning, or a billing portal.

## Hard Gates Before Launch

Do not launch until all of these are true:

- The HDFC merchant account is approved for the payment methods and currencies you intend to offer.
- HDFC has confirmed its sandbox and production API contract, including session creation, order status, callback/webhook verification, retry behavior, order ID rules, amount units, and the final-success status value.
- The backend has durable storage with transactions or equivalent concurrency control and unique constraints. Vercel function memory is not durable order storage.
- Premium Sanity content cannot be queried anonymously outside cc-sync. The repository's `ACCESS_SETUP.md` says the dataset is public; confirm its current dashboard setting. If it is public, make it private or move protected bodies to a private store before launch.
- A test proves a member cannot grant themselves access by editing their Memberstack custom fields from the browser.
- The end-to-end sandbox test suite passes, including duplicate notifications, failed/pending payments, and refund policy.

The article API cannot protect data that is directly accessible from a public Sanity dataset. CORS is not a substitute for private data access.

## Phase 0: Decide the Product Rules

Write these decisions down before coding:

1. Define an annual term precisely: 365 days or a calendar-year anniversary. Store and calculate it in UTC.
2. Decide when renewal becomes available. A simple initial rule is to allow a new purchase only during the final 30 days of access, or after expiry.
3. Decide how an early renewal extends access. A typical rule is to start the new term at the later of payment time and the existing expiry, so the reader does not lose remaining days.
4. Decide if pending orders block new checkouts, how long they remain valid, and how they are expired.
5. Decide the full-refund policy: immediate revocation or another clearly defined outcome. Define partial-refund handling separately; do not infer it from the annual expiry date.
6. Confirm the price, currency, tax presentation, refund terms, and whether international cards/payment methods are supported by the HDFC merchant account.
7. Audit Chargebee for live subscriptions. If any exist, decide whether to honor them until their paid-through date, migrate them, or contact affected members. Do not remove their access by deleting the old checker prematurely.

Avoid calling the HDFC purchase a recurring subscription unless HDFC is configured to create recurring payments and your product supports that lifecycle. The plan here is a prepaid annual entitlement with a manual renewal.

## Phase 1: Verify Accounts and Vendor Contracts

### Memberstack

1. In Memberstack, identify the exact app and environment used by the published Framer site. Confirm test public keys and server secret keys belong to the same test app; do the equivalent for production later.
2. Confirm the server-side Admin API can retrieve the authenticated member and update a test member using the secret key.
3. If you add a `premiumUntil` custom field, verify the exact field key and returned value format. Custom fields are useful for account display, but they must not be trusted for authorization.
4. Attempt to change the field through the member-facing SDK and browser network calls. Memberstack's client SDK documents a custom-field update operation, so assume the value is client-writable unless your own test and Memberstack support establish otherwise.
5. Do not expose the Memberstack secret key in Framer, the browser, CMS fields, or source control. Use separate test and live credentials.

### HDFC SmartGateway

Ask HDFC or your merchant integration contact to confirm these details in writing. The linked integration architecture page is high-level and does not settle these request details.

1. Which sandbox base URL and production base URL apply to your merchant account?
2. What exact auth header/credential format does each API require? Confirm against the merchant's assigned API version.
3. What fields are required to create a payment session? Is a phone number mandatory? Which customer/order references are accepted?
4. What is the maximum order ID length and permitted character set? Do not implement the proposed 21-character/alphanumeric limit until HDFC confirms it.
5. How are amounts represented (major or minor units), and what exact currency values are accepted?
6. What is the exact hosted checkout domain pattern? Obtain sandbox and production hosts; do not trust a host inferred from an example response.
7. Which Order Status API fields authoritatively identify the order, final success, amount, and currency? Confirm the exact settled-success status; do not assume `CHARGED` without checking the contract for your API version.
8. Does HDFC send webhooks for these orders? If yes, what signature/authentication method, retry schedule, timeout, and event identifiers are used? Confirm whether events can arrive more than once or out of order.
9. Can the server query status immediately after the customer returns? What are the expected pending/settlement delays and status API limits?
10. How are full and partial refunds created and queried? Are refunds reported by webhook, status API, or dashboard only?
11. Which payment methods and currencies are enabled for your specific merchant ID? Do not infer international support from the API documentation alone.

If HDFC does not provide a usable webhook, the return page can still prompt a server-side status lookup. Add a scheduled reconciliation process for pending orders so a lost browser return does not strand a successful payment.

## Phase 2: Secure Sanity and Verify the Existing Baseline

1. In Sanity Manage, check the dataset access setting and project plan. The checked-in `ACCESS_SETUP.md` reports the dataset as public; verify whether that is still true.
2. If public, make the dataset private and ensure the Vercel Sanity read token can read it. If private datasets are not available in the current plan, stop this paywall launch and move protected bodies to a private data store.
3. From an unauthenticated context, query a known published article directly in Sanity. Verify that the body is not returned. Check the response body, not only the HTTP status.
4. Verify images, PDFs, and other premium media do not have public URLs that expose the protected material. Private article JSON does not make public asset URLs private.
5. Confirm the exact stored `accessTier` values in Sanity. The current backend defaults to `free` and `plan-3`; do not rely on defaults without checking the published documents.
6. Establish a clean test baseline before the migration. On the attached repository snapshot, `npm test` currently reports 149 passing tests and one failing test: `unknown dues denies access` in `tests/chargebee.test.js`. Resolve or explicitly track this existing failure before using the suite as a migration signal; do not attribute it to HDFC.

## Phase 3: Design Durable Orders and Entitlements

Use the Neon Postgres project selected for this migration. The local Neon CLI context is currently on the `dev` branch; use that branch for schema development and tests. The `production` branch is reserved for the production deployment. The current `dev` branch policy expires non-default branches after seven days, so do not treat it as durable production storage. Keep the database independent of Framer and client-side Memberstack state.

For application traffic, use Neon's pooled `DATABASE_URL`. Keep `DATABASE_URL_UNPOOLED` for migrations and maintenance that require a direct connection. Do not copy the local `.env.local` connection strings into Framer or commit them to source control.

At minimum, persist an order record with:

| Field | Purpose |
|---|---|
| Internal order ID | Backend-generated primary key |
| HDFC order ID | Unique provider reference |
| Memberstack member ID | Verified owner from the backend token check |
| Amount in integer minor units | Exact server-calculated amount; never a browser-supplied amount |
| Currency | Exact server-selected currency |
| Term policy/version | The duration and renewal rule fixed when the order is created |
| Status | Pending, charged, failed, expired, refunded, or another documented provider state |
| Entitlement applied timestamp | Evidence that this order was applied exactly once |
| Provider references/timestamps | Minimum data needed for reconciliation and support |

Add database constraints for unique HDFC order ID and unique entitlement application per order. Add an idempotency key for checkout creation. Never use process-local locks as the only duplicate-order protection.

The entitlement may be stored as a per-member `premiumUntil` value or derived from a ledger of valid payments. If stored as a value, update it transactionally with the payment record. For an eligible renewal, the proposed calculation is `newStart = max(paymentTime, currentPremiumUntil)` and `newUntil = addConfiguredTerm(newStart)`. Define the exact date arithmetic and handle concurrent renewals in a transaction or serialized operation.

For refunds, store the refund against the original order and recalculate entitlement according to the policy from Phase 0. Do not blindly subtract one year from the member's current expiry; another payment may overlap it.

Memberstack may mirror the resulting expiry for a profile/account display, but article access must read the backend's entitlement source. If Memberstack is temporarily unavailable, fail closed for premium access and return a retryable service error; do not fall back to a client field.

## Phase 4: Implement the Backend

Keep the current endpoints' security properties: authenticate Memberstack tokens on the server, derive the member ID from the verified token, validate origins, use no-store responses, and never return provider credentials or raw provider errors.

### Checkout creation

1. Accept only the chosen currency and a client-generated idempotency/request ID. Do not accept member ID, price, amount, term, return URL, or HDFC credentials from the browser.
2. Verify the Memberstack token and retrieve the authoritative member ID.
3. Apply the renewal and pending-order rules from Phase 0.
4. Select amount, currency, and term from backend configuration.
5. Create and persist the pending order before or atomically with the HDFC session creation. Handle provider timeouts by looking up/reusing the same idempotent order rather than creating duplicate charges.
6. Validate the returned payment URL against the confirmed HDFC HTTPS host allowlist before returning it to Framer.
7. Return only the URL and an opaque order reference needed for the return flow.

### Payment confirmation and webhook

1. Treat the browser return parameters and webhook payload only as hints to locate an order. They are not proof of payment.
2. Verify webhook authenticity exactly as HDFC specifies. If no signed/otherwise authenticated webhook is available, do not treat an unverified POST as trusted; use it only if it cannot trigger a grant without server-side status verification and has suitable abuse controls.
3. Query HDFC's Order Status API from the backend using the stored HDFC order ID.
4. Verify the response order ID, final successful status, exact amount, and currency against the pending database record. Confirm the order is associated with that record's member ID; do not trust a member ID from HDFC callback query parameters unless HDFC's contract makes it authoritative and you still match it to your own record.
5. In one database transaction, mark the order charged and apply the entitlement once. A duplicate return request or webhook must not add another term.
6. For pending or unknown status, leave the order pending and return a retryable/pending result. For failures, record the provider result without granting access.
7. Add a scheduled reconciliation task for pending orders and missed webhook events. Bound retries and respect HDFC rate limits.

Implemented HDFC route responsibilities:

- `POST /api/hdfc-checkout`: authenticated; creates/reuses an order and returns the hosted URL.
- `POST /api/hdfc-confirm`: authenticated; confirms only an order owned by the signed-in member.
- `POST /api/hdfc-webhook`: verifies the separately configured webhook Basic Auth, then triggers server-side status verification.
- `GET /api/hdfc-reconcile`: cron-secret protected; rechecks up to ten older pending orders and applies verified terminal outcomes.
- `GET /api/me`: authenticated; returns the backend-calculated premium status and expiry for display.
- `GET /api/article`: returns a protected body only after a current backend entitlement check.

The `hdfc-reconcile` GitHub Actions workflow calls the reconciliation route every 15 minutes. Configure the same `CRON_SECRET` in Vercel and GitHub Actions; if Vercel deployment protection is enabled, also configure the `VERCEL_AUTOMATION_BYPASS_SECRET` repository secret.

`HDFC_ENABLED=true` enables HDFC checkout. Keep `HDFC_ACCESS_ENABLED=false` until UAT payment settlement has been verified; then it selects the Neon entitlement table for `/api/article` and `/api/me`. Chargebee remains the access checker by default. Avoid returning a raw Memberstack custom field or accepting a query string such as `premium=true` as entitlement proof.

## Phase 5: Update Framer

1. Replace the Chargebee-specific subscribe integration with an HDFC checkout integration that calls the backend, then navigates to the validated hosted URL.
2. Keep the current Memberstack login experience. If the reader is signed out, complete login before asking the backend to create an order.
3. Add a published return/status page with explicit pending, success, and failed states. It calls the authenticated confirm endpoint; it does not display success based only on URL parameters.
4. Do not put an HDFC API key, Memberstack secret, price, or access-grant logic in Framer code.
5. Add an account view that reads expiry/status from `/api/me`. Label the action “Renew” and show the actual expiry; do not imply automatic renewal.
6. Ensure protected article bodies are cleared on logout/member change, requests are aborted where possible, and responses are not stored in localStorage, Framer CMS, service-worker caches, or CDN caches.
7. Test on the published staging domain. Framer canvas/editor behavior is not a substitute for a published-site test.

## Phase 6: Configure Test Deployment

1. Use a staging Vercel project or a clearly isolated staging environment and HDFC sandbox credentials.
2. Add server-only environment variables. Names below are suggestions; align them with the implementation and HDFC account contract.

   | Suggested variable | Contents |
   |---|---|
    | `HDFC_ENABLED` | Set to `true` only after all UAT settings below are valid |
    | `HDFC_BASE_URL` | UAT: `https://smartgateway.hdfcuat.bank.in` |
    | `HDFC_API_KEY` | UAT API key; server-side secret only |
    | `HDFC_MERCHANT_ID` | UAT merchant identifier from HDFC |
    | `HDFC_CLIENT_ID` | UAT docs specify `hdfcmaster`; production uses merchant ID |
    | `HDFC_RESELLER_ID` | Set if HDFC confirms it is required for your merchant; docs/examples differ |
    | `HDFC_SESSION_API_VERSION` | Session endpoint version confirmed for your merchant |
    | `HDFC_ORDER_STATUS_API_VERSION` | Order Status endpoint version confirmed for your merchant |
    | `HDFC_PAYMENT_HOSTS` | Exact HTTPS payment-page host allowlist, comma separated |
    | `HDFC_RETURN_URL` | Published HTTPS Framer return page, with no configured query string or redirect |
    | `HDFC_PRICE_INR` | Server-owned price as a decimal string with at most two places |
    | `HDFC_PRICE_USD` | Optional; only if HDFC enables USD for this merchant |
    | `HDFC_TERM_DAYS` | Fixed access term snapshot; currently configured as 365 days |
    | `HDFC_RENEWAL_WINDOW_DAYS` | Renewals open within this many days of expiry; currently 30 |
    | `HDFC_WEBHOOK_USERNAME` | Webhook Basic Auth username configured in HDFC |
    | `HDFC_WEBHOOK_PASSWORD` | Webhook Basic Auth password configured in HDFC |
    | `HDFC_ACCESS_ENABLED` | Keep `false` until HDFC UAT settlement and access tests pass |
    | `DATABASE_URL` | Server-side pooled connection string for the environment's Neon branch |
    | `DATABASE_URL_UNPOOLED` | Direct connection string for migrations and maintenance only |
    | `MEMBERSTACK_APP_ID` | Matching test Memberstack app ID |
    | `MEMBERSTACK_SECRET_KEY` | Matching test Memberstack secret key |
    | `MEMBERSTACK_PHONE_FIELD` | Memberstack custom field key for phone, if your gateway requires it |
    | `ALLOWED_ORIGINS` | Exact published staging origin(s) |

3. Keep production credentials out of staging and source control. Do not copy `.env.local`, `.vercel`, or deployment metadata between machines/projects.
4. Redeploy after setting environment variables. Check that the deployed version is the intended staging project and that no Vercel protection layer blocks the browser's API calls.
5. From the backend root, run `npm run db:check` to verify the configured Neon connection. Run `npm run db:migrate:hdfc` only while the local Neon context is on the `dev` branch. This project has no `build` script because its Vercel API handlers are native Node.js modules; validate with `npm test`, `npm run db:check`, and a Vercel deployment build when the Vercel CLI/project is available.
6. Verify an unauthenticated request cannot create an order, and a signed-in member cannot set the amount or order owner.

## Phase 7: Required Test Matrix

Use HDFC sandbox and Memberstack test members. Never use real payment credentials or real card data in automated tests.

| Scenario | Expected result |
|---|---|
| Signed-out checkout | Denied; no HDFC order created |
| Authenticated unpaid member | Checkout uses server price and verified member ID |
| Browser changes amount, currency, member ID, or return URL | Rejected or ignored; server-owned values remain in use |
| Unapproved payment URL host | Backend refuses to return it |
| Payment fails | No entitlement |
| Payment is pending, then later succeeds | No access while pending; access after verified final success |
| Fake success query parameter | No access without HDFC status confirmation |
| Webhook with invalid authentication | Rejected; no grant |
| Duplicate webhook | One order and one entitlement grant |
| Return and webhook arrive concurrently | One entitlement grant |
| HDFC says success but amount/currency/order ID mismatches stored order | No grant; alert/log safe reference for investigation |
| Another member tries to confirm the order | Denied; no grant or disclosure of another member's data |
| HDFC API timeout or malformed response | Fail closed; order remains reconcilable |
| Two simultaneous checkout requests | One valid pending order or a deterministic conflict; no duplicate charge |
| Renewal inside the allowed window | Correct extension rule; no loss of existing paid time |
| Expired entitlement | Premium request denied |
| Memberstack custom field edited by member | Premium access unchanged unless the backend ledger grants it |
| Full refund | Access changes exactly according to the documented refund policy |
| Direct anonymous Sanity request | Premium body is absent |
| Premium API request from allowed Framer origin | Body returned only for the verified member with current entitlement |
| New article publish/sync | Framer metadata updates; protected body is not synced |

Also test the real published Framer staging origin and inspect browser network responses for tokens, secrets, payment data, and protected content leakage. Add rate limiting to public checkout and confirmation routes before production.

## Phase 8: Production Cutover

1. Confirm the sandbox matrix is green and the existing test baseline is understood.
2. Review the HDFC merchant's production API URLs, credentials, allowed IP/origin requirements, webhook configuration, settlement timing, refund process, and support escalation path.
3. Configure live server credentials only in the production secret store. Keep sandbox and live environment selection explicit to prevent accidental cross-environment requests.
4. Deploy the production backend with HDFC access behind a controlled cutover flag. Verify health/config checks fail closed if credentials or the database are missing.
5. Confirm how existing Chargebee members will retain access. For test-only Chargebee data, document that no migration is needed. For any live access, preserve it until its paid-through date or migrate it intentionally.
6. Run a low-value live transaction only if HDFC and your finance/refund policy permit it. Verify settlement in HDFC, confirm the backend's status lookup, confirm the member gets exactly one entitlement, then refund it and verify the agreed refund behavior.
7. Monitor pending-order age, provider errors, duplicate notifications, mismatched amounts, Memberstack failures, and database failures. Do not log API secrets, authorization headers, full payment details, or hosted URLs containing sensitive tokens.
8. Roll back by disabling HDFC checkout creation, not by deleting order history. Keep confirmed successful payment records and continue enforcing their valid entitlement.

## Phase 9: Remove Chargebee

Only remove Chargebee after HDFC has been live and verified and existing Chargebee entitlements have a documented disposition.

1. Search the repo for `Chargebee`, `CHARGEBEE_`, and Chargebee URLs/API calls. Review all matches, including Framer code, tests, docs, and deployment settings.
2. Remove Chargebee access checks and checkout/portal routes, including relevant implementations in `lib/chargebee.js`, `lib/checkout.js`, `lib/membership.js`, and `api/portal.js`. Preserve `/api/me` and `/api/checkout` behavior if those endpoints are still used; replace their internals rather than deleting routes blindly.
3. Replace Chargebee-specific tests with HDFC status, order, and entitlement tests. Keep all previously established article access, origin validation, no-store, and failure-closed tests.
4. Remove Chargebee-only environment variables from `.env.example`, Vercel environments, and setup docs after confirming no production deployment needs them. Never remove unrelated environment settings.
5. Update Framer Subscribe and return page integrations and remove old Chargebee portal links.
6. Re-run the full test suite, deploy, verify premium access and expired access, and check logs for any remaining Chargebee requests.
7. Revoke Chargebee API keys after the migration and any required billing-record retention/export is complete.

## Troubleshooting Guide

| Symptom | Check |
|---|---|
| Checkout returns configuration error | HDFC environment, credentials, database connection, configured prices, and allowed origin |
| Checkout URL is rejected | Compare its HTTPS origin to the exact HDFC host allowlist confirmed by HDFC |
| Payment succeeded but access is pending | Query HDFC status for that stored order; inspect reconciliation job and idempotent grant state |
| Browser says success but backend denies | Confirm HDFC final status, amount/currency, order ownership, entitlement transaction, and expiry calculation |
| Duplicate payment attempts | Check checkout idempotency, unique constraints, pending-order rules, and provider timeout handling |
| Webhook is rejected | Confirm HDFC's configured callback URL and exact signature/authentication contract; never disable verification to make a test pass |
| Article API grants access after field edit | Backend is trusting the Memberstack field; switch authorization to the backend ledger immediately |
| Premium body is visible through Sanity | Dataset or media is public; stop launch and secure/move the protected content |
| HDFC is unavailable | Fail closed for new grants, preserve pending orders, and retry/reconcile safely |

## Documentation References

- [HDFC SmartGateway integration architecture](https://smartgateway.hdfc.bank.in/docs/smartgateway-api-ref-basicauth/docs/overview/integration-architecture)
- [Memberstack Admin REST API quick start](https://developers.memberstack.com/admin-rest-api/quick-start)
- [Memberstack Admin REST API member actions](https://developers.memberstack.com/admin-rest-api/member-actions)
- [Sanity datasets](https://www.sanity.io/docs/content-lake/datasets)
- Repository access setup: `ACCESS_SETUP.md`
- Existing Chargebee test checkout guide: `CHECKOUT_SETUP.md` (reference during removal only)