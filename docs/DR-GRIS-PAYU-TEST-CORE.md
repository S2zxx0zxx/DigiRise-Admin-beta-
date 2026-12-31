# PayU sandbox protocol candidate

This protocol module is now used by disabled candidate routes only; no UI is mounted. Existing Razorpay history and ledger reducers are untouched; narrow cross-provider reservation and quote locks are extended below. It builds only sandbox requests with explicit test configuration, and does not execute any request or mutate data. No live provider keys or endpoint support. Use a separate authenticated DigiRise test merchant; a mode string cannot prove key provenance. No FinCo key reuse. Credentials are not placed in source, client output, logs or CI.

Before route integration: verify approved distinct isolated Firebase project/default DB, test merchant identity, exact HTTPS callback origin and route; persist a unique drp_ transaction ID, immutable quote and merchant binding before any form redirect. Callback validation is not capture. The independent authenticated Verify Payment response must match canonical amount, provider status, ID and context, then use a separately reviewed atomic payment evidence reducer. A missing or conflicting record must fail closed. No automatic retry for new attempts, no refund or settlement support in this candidate. Add real staged callback, cross-user/quote isolation, idempotency, refund workflows, exact provider delivery and regression gates before activation. No production or provider acceptance is claimed.

Official docs: https://docs.payu.in/docs/payu-hosted-checkout-build-integration ; https://docs.payu.in/docs/hashing-request-and-response ; https://docs.payu.in/reference/verify_payment_api ; https://docs.payu.in/docs/generate-test-merchant-key-and-salt .

## Internal checkout candidate
`server/payu-test-checkout.mjs` requires explicit DR_OS_V3_PAYU_TEST_ENABLED, isolated database URL, DR_FOUNDER_UID, DR_PAYU_TEST_MERCHANT_ID, DR_PAYU_TEST_MERCHANT_KEY, DR_PAYU_TEST_MERCHANT_SALT and DR_PAYU_TEST_CALLBACK_ORIGIN. Legacy checkout and Razorpay flags must be off; the trusted state must explicitly enable payuTestEnabled. Only recent founder-approved exact quotes can reserve a single namespaced attempt; atomic storage and Verify Payment provider fetch remain injected, with synthetic tests only. The stored attempt freezes quote, merchant identifier, merchant-key digest, origin and project; collision/changed quote/foreign context fails closed. No real customer data is transmitted: form uses synthetic placeholder identity only. Successful provider verification is isolated as captured_review_required; no commission, invoice, project, ledger, refund or payout occurs. Legacy checkout and quote/assignment locks recognize pending PayU attempts to prevent cross-provider takeover. No runtime storage binding, guest integration, migration, provider acceptance or deployment exists; review before activation.

## Disabled HTTP and Firebase adapter
Candidate source routes `/api/payu-checkout` (recent Founder MFA + same-origin POST) and `/api/payu-callback` (exact callback host + bounded raw signed form POST) now use the existing RTDB `v3Finance` atomic adapter only when the exact isolated database/project matches the dedicated PayU SDK app. Both Worker outer gate and PayU inner gate default disabled; no runtime flags or credentials are provisioned. `DR_PAYU_TEST_APPROVED_ORIGIN` must exactly match `DR_PAYU_TEST_CALLBACK_ORIGIN`, must be a dedicated staging/test/sandbox hostname under digiriseindia.tech, never apex or www. Verification uses only fixed test endpoint, no redirects, 4s deadline and bounded JSON. Per-isolate concurrency and exact transaction in-flight admission limit duplicate callback work, and once captured, a signed exact replay returns the stored review status without another provider request. These controls do not replace external rate limiting or durable ingress. Failed or cancelled callbacks remain fail-closed locked: no terminal release/reissue is supported without a separately verified PayU terminal state/recovery policy and owner-reviewed atomic transition. No real provider delivery, Firebase emulator integration of this adapter, actual payment, customer data or deployment performed.

## Pre-storage callback and Worker binding hardening
The callback validates bounded, duplicate-free exact synthetic fields and merchant reverse hash before initializing Firebase or reading any root state. Only an authenticated envelope proceeds to lookup and independent quote/amount validation. Explicit Worker env bindings pass solely to PayU handlers; legacy handler arguments are unchanged. PayU initializes a dedicated named Firebase Admin app from the exact isolated project/database/service-account binding, refuses a changed cached configuration, and rejects Firebase auth/database emulator flags from either process or Worker scope. Synthetic local tests use injected mock stores rather than the real Firebase adapter; no live or emulator binding run is claimed. Failed/cancelled attempts remain locked pending independently proven terminal recovery protocol; no forced unlock, automatic retry, guest UI or paid-state claim.

## Founder preview only
The existing authenticated Founder quote detail view now shows an explicitly admitted local PayU sandbox preview or correct pending/review-lock/capture-observed/conflict status, never a paid state. Preview admission requires recent Founder identity, server state flag, matching staging host and both explicit PayU origin bindings; default is disabled. Existing legacy history and controls remain available in their existing scoped mode. The preview button renders only the approved INR amount and a synthetic/no-payment notice. It performs no API write, does not reserve an attempt, exposes no provider form, and cannot submit, open a provider, initiate customer checkout or issue a guest link. Service worker static cache generation bumped for the updated workspace module. Credential binding, independently verified terminal recovery, real provider callback and production readiness remain open.

Dependency-free Firebase scope validation is exercised before SDK installation (the original hosted workflow order). SDK import is separately checked after dependencies are installed. Browser fixture extended for Founder preview and lock rendering; local browser binary initially unavailable and download blocked, so only the local synthetic DOM harness is claimed until hosted Chromium evidence arrives.

## Noncapture review lifecycle
Official PayU statuses distinguish captured from bank authorization, pending, failed, cancelled and abandoned attempts: https://docs.payu.in/reference/payment-state-explanations and https://docs.payu.in/docs/payu-hosted-checkout-faqs . These descriptions do not establish a universal irrevocable finality/reversal guarantee. A matching authenticated callback followed by a matching independent Verify Payment observation of supported noncapture status is recorded in bounded immutable observation history (eight distinct observations maximum) and exposes a Founder review lock. An unknown/not-found/malformed/contradictory response remains unresolved and does not release the lock. A later exact matching independently captured observation may advance the same transaction to captured review, preserving prior observations; another payment identity cannot replace it. No automatic retry, reissue, alternative gateway, release, refund, reversal, commission, accounting or project action is supported. Recovery/reversal acceptance requires provider-proven terminal semantics and an owner-approved policy; no real provider calls or payment acceptance from this source change.

## Private sandbox website handoff candidate (not live; no customer link)
The existing Founder quote review can optionally reserve **one** synthetic
PayU sandbox attempt and return a short-lived private handoff link. It is not
the customer portal or a public payment link. The ordinary Founder preview
remains local-only and does not reserve anything. The extra action is visible
only when the server selects PayU, verifies the exact isolated staging host and
recent Founder identity, and both the additional runtime and persisted handoff
flags are explicitly enabled. Selected-but-unavailable PayU no longer displays
actionable legacy create/recover/link controls; historic legacy evidence remains
readable.

New route `/api/payu-handoff` is POST-only, bounded, same-origin and disabled
by default. Preparation locks the exact immutable approved catalog quote,
requires its approving Founder, and preserves cross-provider guards. A
one-time grant is signed in a distinct context (merchant, key digest, project,
origin and purpose) and only its hash is persisted; incorrect signatures are
rejected before Firebase initialization. The dedicated handoff page removes
the fragment before requests, exchanges the grant for a short-lived
HttpOnly/Secure/SameSite=Strict host-only session, and exposes only a synthetic
amount/reference and review status. An exact session can obtain a single
server-generated sandbox form; duplicate or expired access cannot issue a new
form. The browser form expires locally after at most three minutes; a
previously exposed sandbox hash cannot be remotely revoked by the page. The
page never auto-submits. It requires an explicit second click to
POST the exact test-only fields to `https://test.payu.in/_payment`; no
merchant salt, real customer data, real payment, customer notification or
provider SDK is required for source verification. The authenticated workspace
and historic Razorpay CSP are unchanged; the distinct handoff page has a
strict test-endpoint-only form policy and network-only navigation. A failed,
abandoned or response-uncertain handoff remains locked for review, not an
automatic reissue, ledger credit, project creation or paid claim.

Required one-time staging inputs, **not yet configured**: original PayU test
admission values, a separate cryptographically random
`DR_PAYU_TEST_HANDOFF_SECRET` (minimum 32 characters; not merchant key or
salt), `DR_OS_V3_PAYU_TEST_HANDOFF_ENABLED=1`, and the isolated trusted root
`payuTestHandoffEnabled=true`, in addition to exact project/service account
and all existing admission flags. Real staging owner approval, independent
per-IP/distributed ingress limits, secure secret binding, actual test
credentials/provenance, real callback/reversal/reconciliation verification
and exact browser access remain essential before enabling. Never use the
FinCo merchant, production database or live endpoints. The protected
sandbox route cannot become live merely by changing env flags.

Production customer checkout requires separately approved merchant/legal
website identity, policy pages/terms, settlement/fee and refund policy,
a live-only credential scope and provider adapter independently designed and
reviewed for approved customer identity/authorization, trusted signed
callbacks, one-order idempotency, reconciliation, refunds/chargebacks,
commission/credit/project admission and failure recovery. None of those may
be inferred from PayU's website approval or from synthetic tests. The existing
legacy artifact/history remains unchanged. No merchant request, production
deploy, credentials, payment or merge performed in this source tranche.

Verification: dependency-free tests cover exact approved quote, scoped
Founder issuance, default disabled, signed grant/session, replay, mismatched
origin/merchant/quote/amount, expiry, role, one preparation and no ledger
mutation; browser form validator rejects live endpoints and injected fields.
Hosted CI adds an intercepted Chromium fixture for 390/1440 widths. The local
Chromium wrapper exists but its binary was absent; local actual browser
execution is not claimed.

## First collection after PayU approval (operator checklist)
1. Independently verify DigiRise's actual Live merchant/domain activation,
   Payment Links entitlement and agreed fees/settlement terms before accepting
   payment. Keep FinCo completely separate. Provider website approval alone
   does not prove every payment product is active.
2. Use the existing owner-approved immutable quote/version and documented
   customer acceptance for each collection. Bind its exact INR amount to the
   agreed milestone: one-off 50/30/20 **only where the written agreement says
   so**, and managed monthly advance only under its approved terms. No invented
   tariffs, installments, taxes or milestone amounts.
3. For the initial no-code Payment Links option, create one active, fixed-amount
   collection path per approved milestone with a unique opaque reference,
   bounded expiry, single-use / one successful payment, no partial payment,
   no automatic sharing or parallel PayU Hosted Checkout path. Check the exact
   account supports those controls before using a link. Never create a second
   link for an uncertain result; independently verify and reconcile the first.
4. Record provider transaction/reference, capture and fees in reconciliation
   review. Capture is not settlement, commission, invoice issuance or proof
   that a project is activated. Confirm settlement independently and apply the
   existing approved financial/commission policy only through reviewed ledger
   transitions; preserve reversals/refunds and historical evidence.
5. Keep Payment Links API client ID/client secret separate from Hosted Checkout
   merchant key/salt and from the sandbox handoff secret. Bind only verified
   correct-environment credentials using protected entry; never put any secret
   in source, a browser, logs or CI. Test callbacks, unknown/duplicate/failed/
   cancellation/reversal cases and actual reconciliation before customer-facing
   live activation. No live link, send or payment was created in this work.

## Unoffered handoff recovery and verified browser return
Founder issuance requires recent authenticated Founder approval. **Consuming
the short-lived grant is bearer access, not another Founder authentication**;
never share the grant with a customer or another person. An unoffered attempt
may be reissued or revoked by the same recent Founder with an exact generation
CAS. This invalidates every prior grant/session, retains one immutable
transaction/quote and bounded append-only recovery audit (eight changes
maximum, no deletion; the last change is reserved for revocation so an
active grant can never be stranded by the cap), and preserves cross-provider locks. No new order or
quote can be created. Reissue requires unexpired approved terms. Revocation
may disable an expired unused grant but does not unlock the quote. An offered
or ambiguous/malformed form marker, any observation, or captured/noncapture
review prohibits reuse, rotation, and automatic retry. Concurrent preparation
and recovery have a single atomic winner.

The handoff form's `surl` and `furl` now point only to the exact dedicated
staging `/api/payu-return` browser POST endpoint. The original
`/api/payu-callback` remains the JSON verification ingress. Both validate
bounded raw signed fields and independently verify exact provider evidence
before committing review; shared per-isolate callback admission rejects
parallel duplicate txn work. The browser return then serves a fixed private
no-store HTTP 200 HTML review notice, with no transaction ID, amount, hash,
token, secret, payment-success claim or redirect. No Strict cookie is needed
for this cross-site POST. The notice is **not** a receipt. Provider browser
return delivery, S2S webhook delivery and independent reconciliation remain
actual staging acceptance gates. Official PayU sources distinguish browser
POST from server webhook and prohibit relying on the redirect alone:
https://docs.payu.in/docs/payu-hosted-checkout-workflow and
https://docs.payu.in/docs/payu-hosted-checkout-faqs .

### Static response-header admission (must be independently observed)
The repository's exact Vercel candidate `/payu-test-handoff.html` header
configuration includes `frame-ancestors 'none'`, `X-Frame-Options: DENY`,
private `no-store`, `nosniff` and the test-only form target. The static HTML
meta tag **cannot enforce** frame-ancestors. A same-frame JS check is only
defense in depth. The current Cloudflare candidate Worker is API-only; the
actual static serving path and response headers on a dedicated Cloudflare
staging hostname are not verified. Do **not** assume the Vercel config applies
there or infer support from meta. Before enabling handoff, independently GET
the exact approved staging URL for `/payu-test-handoff.html` without following
redirects and attest the real response is 200 with no-store, frame-ancestors
none, X-Frame-Options DENY, nosniff, no-referrer and a CSP restricted to
`https://test.payu.in/_payment` for form submissions. Only then set
`DR_PAYU_TEST_HANDOFF_HEADERS_VERIFIED_ORIGIN` to that exact observed origin.
Absent or mismatched attestation disables handoff at both quote and API
admission. This is a manual runtime acceptance gate, not proof supplied by
source or synthetic tests, and must be repeated with any hosting change.
No static deployment, actual external header check, PayU payment or real
customer portal was performed.
