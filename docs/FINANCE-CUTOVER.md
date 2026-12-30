# DR-OS-V3 finance candidate — release prerequisites

## Safety state
Preview and production must keep DR_OS_V3_FINANCE_ENABLED unset or 0 until controlled acceptance. No secrets belong in this repository. Existing browser-based auth, credentials, data and rules remain unchanged pending a migration; this API is not a replacement until the screens use it. Never set the new feature flag in production merely because the unit tests pass.

## Provider configuration (server environment only)
- DR_FIREBASE_PROJECT_ID, DR_FIREBASE_DATABASE_URL, DR_FIREBASE_SERVICE_ACCOUNT_JSON: matching dedicated Firebase project/service credential with only required Auth verification and database access. Store in hosting secret settings, not browser code.
- DR_FOUNDER_UID: actual sole founder account, email verified, MFA enabled, custom claim role=founder.
- Partner user: verified email and custom claim role=partner, linked by server-owned v3Finance/members/{uid} = {active:true,partnerId:...}. Anonymous users are denied.
- DR_OS_V3_FINANCE_ENABLED: set to 1 only in an isolated staging project after prerequisites.
- Firebase Admin verifyIdToken(token,true) checks revocation. Founder finance mutations also require MFA and authentication within five minutes. Use bearer ID tokens only; never store them manually in localStorage or query parameters.

## Storage contract
v3Finance root: schemaVersion:1, enabled:true, members, ledgers, paymentEvidence, settlementEvidence, paymentClaims, settlementClaims. This root is server-only; no public read/write. Each ledger is {partnerId,entries,payouts,operations}; migrate opening balances only from reconciled, traceable payment and payout records. All amounts integer INR paise. Missing root or ledger refuses writes rather than inventing an initial balance.

Payment evidence: trusted verified record with currency INR, status verified, paymentId, partnerId, amountPaise, commissionBps. Settlement evidence: trusted verified record with currency INR, status verified, partnerId, payoutId, amountPaise, canonical reference. Evidence ingestion is deliberately not a browser/finance API feature. Independent verified payment/bank reconciliation and duplicate-provider-ID acceptance must precede activation. Never manufacture evidence or treat lead/deal stage as collection.

API: GET /api/finance?partnerId=... returns authorized partner balance summary; POST accepts exact credit/reserve/settle/reject schemas documented in server/finance.mjs. Client must reuse operation ID only for an identical retry. All responses private no-store. The API never performs an external fund transfer and never treats a typed UTR as bank verification.

## Cutover gate (all required)
1. Freeze legacy financial mutations and snapshot/export authorized backup; independently reconcile each partner, deal, paid payout and opening balance, report inconsistencies, preserve source IDs and audit history.
2. Create verified real identities and one-to-one mapping; enforce founder MFA, revocation and session management; test cross-partner authorization.
3. Implement trusted payment and bank evidence ingestion, qualified payout process, rollback and immutable audit archive; no financial success based on simulated data.
4. Configure isolated test Firebase project, emulator integration tests (rules, actual concurrent transaction and rollback), negative role paths, migration dry-run and record-by-record reconciliation.
5. Implement expense/commission/payout UI controls for both portals behind the secure API; remove all legacy direct financial access and anonymous auth in the same deployment; test live authorized sign-in, sign-out and recovery.
6. Enforce deny-by-default database rules after migration and frontend cutover, verify no legacy endpoint bypass. Stage and production deployments must have budget/rate limits, backup and alerts before enabling.
7. Pilot storage is a single RTDB finance root to make uniqueness transactional. Track database bytes, latency and retry contention. Fail closed on oversize, and migrate before root snapshot size or contention becomes a cost/performance issue; do not claim high-scale performance.
8. Run release gates against the exact locked plan and get owner-controlled acceptance of real transactions before production promotion. Rollback must not reopen anonymous financial writes.

## Identity candidate
Set DR_OS_V3_IDENTITY_ENABLED only in isolated staging. DR_FIREBASE_WEB_CONFIG_JSON is public web SDK config for the same staging project (not a service account). Initialize the server-only v3Identity root {schemaVersion:1,enabled:true,applications:{}} during controlled setup. Confirm email verification/reset action URL, authorized domains, enumeration protection, abuse quotas and TOTP MFA provider support/charges before activation. Review approval records approved_pending_provisioning, not active access; founder-controlled verified membership migration and claims assignment must be implemented and verified before portal cutover. Route identity.html intentionally has no link to the legacy admin or partner pages and remains disconnected from current production login.

### Offline reconciliation tool
`node scripts/migration-dry-run.mjs <private-input.json> <new-report.json> <new-disabled-candidate.json>` reads only an authorized local export. The input contains legacy (partners/deals/payouts), identityMap (legacy partner code -> verified UID), independent paymentEvidence and payoutEvidence maps keyed by partner then legacy record ID, and confirmedPending. Each deal needs verified payment evidence or explicit not_collected classification. Differences, orphaned records, duplicate references, pending payouts missing confirmation, and legacy referral bonuses block candidate creation. A clean output is disabled and all member identities inactive. It contains no old names, emails, contact fields or UPI data; preserve original encrypted backup separately. This is not an import script, and no actual production export or write has taken place. Owner review of historical records and external evidence remains mandatory.

### Private business engine
Business candidate is disabled unless DR_OS_V3_BUSINESS_ENABLED=1 AND reconciled v3Finance root is enabled with business.enabled=true. It shares the server-only, bounded pilot transaction root so tenant membership revocation and business writes cannot race. It never credits commission on deal stage. Configure actual catalog via founder-authenticated service operations after staging acceptance. No new paid service; full integrations, production throttling and indexed storage scaling must be validated before promotion.

### Rewards, resources and destinations
Founder-published text resources are server controlled. Reward tier definitions must be explicitly approved and configured at business.rewardPolicy.tiers; do not assume old bonuses represent earned income. Verified deal milestones use reconciled paymentEvidence linked to the actual deal and payment claim. Referral evidence and verified bonus evidence require independent ingestion; no self-referral or duplicate invitee/bonus ID. Payout reservation now also requires server-owned payoutDestinations/{partnerId} with status verified, matching partnerId, and destinationId. Optional maskedLabel is the only display value. Destination intake/verification, settlement producer and transfer do not exist in this candidate, and no raw bank or UPI data is stored or returned here.

### Controlled partner provisioning
DR_OS_V3_PROVISION_ENABLED=1 additionally requires DR_OS_V3_STAGING_PROJECT_ID to match DR_FIREBASE_PROJECT_ID, and the finance root to have migrationAccepted=true after independent migration acceptance. Never use this flag in the legacy production project. Approved applications can be provisioned by the verified founder through the staging workspace. The saga creates inactive membership first, assigns the partner claim, then activates; exact retry completes safely if final status update fails. Claims do not grant finance/business access by themselves. Existing memberships require explicit migration reconciliation. Production activation still requires a separately reviewed cutover.

### Razorpay intended payment adapter
The recovered checkout contract names Razorpay; actual account readiness is not verified. DR_OS_V3_RAZORPAY_ENABLED=1 requires isolated staging and only rzp_test_ keys, DR_RAZORPAY_KEY_SECRET, and DR_RAZORPAY_WEBHOOK_SECRET in secure hosting settings. Endpoint /api/razorpay-webhook checks the exact raw body; payment IDs are re-fetched using server test credentials and compared against server-owned checkoutOrders/{orderId} holding provider=razorpay_test, currency=INR, amountPaise, dealId, partnerId, commissionBps. Existing landing checkout must populate this authoritative mapping, never accept it from browser or webhook metadata. Refund creation/processing creates a finance hold and disputed evidence; it never invents a reversal or allows new payout/credit until independently resolved. Actual raw-body runtime, signed test provider events, merchant reconciliation, refund/chargeback workflow and bank settlement are mandatory before release.
