# Privacy Audit

**Step 11.3 — 2026-12-05.** Source-and-document review of the current
frontend/backend checkout. No real account, production database, mail provider,
or external AI/Kite credential was used.

## Executive result

A claim-by-claim comparison with a published privacy policy is **not possible**:
this checkout now contains [draft legal text](./legal/PRIVACY_POLICY_DRAFT.md),
but no approved, published policy document or policy URL exists.
[LEG-02](../../research-paper-backend/docs/REQUIREMENT_ANALYSIS.md#leg-02-privacy-policy)
still requires a published, owner/lawyer-reviewed document; the
[registration form](../extension/src/sidepanel/account/AuthScreens.tsx:135)
currently asks users to accept a versioned “Privacy Policy” without linking to
its content. Accordingly, the [data design](./DATA_DESIGN.md) and
[compliance analysis](./COMPLIANCE_ANALYSIS.md) are treated as intended claims,
not as a substitute for the policy.

The audit found material implementation mismatches that must be treated as
privacy bugs before a policy is approved. In particular, backend retention
purges are not scheduled, the “clear local data” action removes only IndexedDB,
and deletion-request retention differs from the documented period. Legal bases,
processor locations, production log retention, and backup rotation remain
unverified; this report makes no legal determination.

## Data inventory

“Access” describes code-level access paths visible here. Production operator,
hosting, and vendor access cannot be confirmed without deployment/provider
configuration. The backend inventory is grounded in the
[current Flyway migrations](../../research-paper-backend/backend/src/main/resources/db/migration/);
the extension inventory is grounded in the
[Chrome storage declarations](../extension/src/core/storage/chromeStorage.ts) and
[IndexedDB schema](../extension/src/core/idb/appDb.ts).

| Datum / purpose | Current storage and contents | Who can access / disclosure | Retention and deletion path | Basis recorded or documented |
|---|---|---|---|---|
| Account identity | MySQL `users`: email and normalized email, optional display name, email verification time, account state, public ID, token version, MFA flag, created/updated times, Argon2 password hash. | Account services; authenticated user-facing profile/export endpoints; database/service operators with infrastructure access (deployment access unverified). | Account life; account deletion enters a 7-day grace period then deletes the user row. Unverified-account 7-day purge is designed but has no implementation found. | Account creation/sign-in is described as necessary for the requested account service. No per-purpose legal-basis record. |
| Terms/privacy acceptance | MySQL `consents`: document (`TERMS`/`PRIVACY`), version, acceptance timestamp, client IP, truncated user-agent. Created only for a newly created account. | Account service; user's authenticated export; database/service operators. | Cascades with user deletion after the grace period. No separate consent-retention decision is implemented. | Checkbox acceptance is recorded as consent evidence, but no linked policy content, purpose field, or independent basis field exists. |
| Email verification/change tokens | MySQL `email_verification_tokens`: SHA-256 token hash, purpose, optional new email, creation/expiry/use timestamps. Raw token is sent in email, not stored in this row. | Auth service; configured SMTP transport receives the destination email and token-bearing message. SMTP provider is not identified in this checkout. | Tokens expire for validation, but expired/used-row purge method has no caller or scheduled job found. Cascades on account deletion. | Account verification/security operation; no separate basis field. |
| Password reset | MySQL `password_reset_tokens`: SHA-256 token hash, timestamps, requested IP. Reset message goes through configured SMTP. | Auth service, SMTP provider for message delivery, database/service operators. Export returns request times/IP but not token hash. | Expiry stops token use; row purge method is not scheduled/called. Cascades on account deletion. | User-requested account recovery/security; no separate basis field. |
| Sessions / refresh credentials | MySQL `refresh_tokens`: token hash, family ID, device label, IP, user-agent, created/last-used/expiry/revocation times and reason. Extension stores the raw refresh token locally; access token is in extension session storage and memory. | Session service; authenticated session list/revoke/export endpoints; local extension service worker; database operators. | Intended idle/absolute expiry and 30-day post-expiry/revocation retention in design. Repository purge method has no caller/job found. Cascades on account deletion; local refresh token is removed on logout. | Needed to authenticate and manage sessions; no basis field. |
| Security/access events | MySQL `security_events`: event type, IP, user-agent, limited JSON metadata, timestamp. Rate-limit cache keys contain request IPs and, for registration, normalized email addresses in process memory. | User can view a limited, masked event feed and export own events; backend service and database operators can access stored event details. Rate-limit keys are process-local. | Design says 365 days; repository delete method has no caller/job found. User deletion cascades events. Caffeine rate-limit cache is capped at 100,000 keys and expires entries after 2 hours idle. | Security/account protection is the documented purpose; no per-event basis or configured retention control. |
| Account-deletion requests | MySQL `deletion_requests`: public request UUID, nullable user ID, mode/status, requested/effective/cancelled/completed times, requested IP. Completed requests clear user link and IP, but retain UUID and timestamps. Cancelled requests retain user link/IP. | Deletion service; authenticated export while account exists; database operators. | Completed rows have no 3-year purge. Cancelled rows have no 90-day purge. Completed UUID remains pseudonymous/linkable data, not proven anonymous. | Account deletion workflow. A 3-year anonymous-record / 90-day cancelled-record policy appears only in design. |
| Preferences and account export | No `user_preferences`, `alert_rules`, OAuth, MFA challenge, TOTP, or recovery-code table exists in current Flyway migrations. Account export is generated on demand and returned to the authenticated user; it is not stored by the export service. | Export endpoint requires recent authentication. Production preference-sync and the other design-only tables are not present in the current schema. | Export file is downloaded to the user's device; local file retention is user-controlled. | Account access/export is a documented user right; no separate consent row. |
| Extension app preferences / acknowledgements | Extension-origin `localStorage`: `ui.appSettings` (chain/window, market interval/retention choices, theme/flash, AI disabled flag), `ui.disclaimerAccepted`, `ui.onboarding.completed`, `market-selector-favourites`, and `market-selector-recents` (selected underlying symbols). | Extension pages on the user's browser profile. These are not sent to the backend by the storage code reviewed. | Persist until changed or extension-origin data is removed. Current “clear local data” button does not remove them. | User-selected preferences/acknowledgements; no remote consent record for disclaimer/onboarding. |
| Extension `chrome.storage.local` | `auth.refreshToken`; `auth.user` summary (public ID, display name, verified/MFA flags); `vault.kite` and `vault.gemini` encrypted blobs; vault KDF metadata/settings/attempt counters; `ai.settings` (enabled/tier/model, warning acknowledgement timestamp, key last-four); `ai.usage` (date, request/token counts, minute timestamps). | Extension contexts; local browser profile. Refresh token and user summary are not encrypted; Kite/Gemini key blobs are AES-GCM encrypted. Gemini/Kite keys are decrypted for their direct API calls. | Refresh token removed on logout; vault slots only on forget/wipe; other settings/usage persist until changed or removed. The local-data button does not clear these values. | AI has an explicit local opt-in/warning acknowledgement, but it is not a backend consent row. Other settings are user configuration. |
| Extension `chrome.storage.session` / process memory | Backend access token; derived vault key and unlock times; Kite API key, access token, Kite user ID/login time; AI cooldown; Kite/WS and instrument-loader status. Live quotes/ticks and analytics exist in memory. | Extension service worker/offscreen and relevant extension pages. Session storage is extension-local and cleared with browser session; process state may end on worker/document restart. | Session clear, lock/auto-lock, disconnect, token expiry, or browser restart as applicable. No separate server copy of these session values is intended. | Functional authentication, vault, and market-session state. |
| IndexedDB | `optionchain` schema defines `instruments` (exchange instrument metadata), `meta` (loader progress), `oi_snapshots` (spot/OI/volume/LTP typed arrays), `journal` (manual trade details, prices, notes), `alert_log` (observed values/messages), and `ai_history` (user/model text). Production code currently writes instrument rows and loader metadata; no production writer for the other listed stores was found. Analytics reads snapshots. | Extension code in the user's browser profile; data is not sent to the backend by the reviewed writers. | Instrument rows are pruned to `KITE_CONFIG.instruments.keepDays` after a successful load. No production cleanup for snapshots, journal, alert log, or AI history was found. Deleting the database removes all six stores. | Market/journal are documented as device-only. Journal is user-entered; snapshots/instruments are market data, not account identifiers. |
| AI prompt, context, response, and API key | When AI is enabled, app-generated analytics context and free-text question are sent directly to Google Gemini; response returns to the extension. Key is in the encrypted vault and is sent in the direct Google Authorization header. Current production code does not write `ai_history`; chat state is transient in the UI. | Google receives the prompt/context, free-text question, response request, and API key; extension handles the response. The structured context builder excludes account email/user ID, but free-text questions are user-controlled and can contain personal data. | Prompt/response are not persisted by a production IndexedDB writer found. Google's retention/training treatment depends on the selected tier/terms and must be accurately disclosed. | AI use is optional and off by default; local opt-in and free-tier warning acknowledgement exist. Google-side processing terms/legal basis are not verified here. |
| Kite account and market data | Kite API key/secret encrypted in local vault; API key/access token/Kite user ID in extension session; quotes/ticks/chain data in memory and instruments in IndexedDB. | Sent directly from extension to Zerodha Kite endpoints; not sent to this backend by the reviewed code. The user's browser profile can access local records. | Credentials until user forgets/wipes them; session tokens expire/disconnect; instrument data follows loader retention. Other market stores currently lack writers/cleanup. | User connects own broker account; consent/terms for Zerodha processing and market-data storage are external dependencies, not verified here. |
| Transactional email | Email addresses and verification/reset/change/deletion links/messages are constructed by backend email handlers and sent using configured SMTP. | Backend and configured SMTP provider. Provider, region, delivery-log access, and retention are not identified in this checkout. | Provider-specific retention is unknown; backend does not control provider mailbox/log deletion. | Transactional account/security messages only; marketing is explicitly not planned. |
| Backend logs / backups | Design expects redacted operational logs containing IP/request metadata and encrypted DB backups. Runtime deployment/logging/backup settings are not included here, so actual fields, viewers, regions, and deletion windows cannot be inventoried. | Hosting, logging, and backup operators are unknown. | Design mentions 30-day log retention and backup rotation, but values/provider and deletion/restore behavior are unverified. | Operational security, as design intent; not a verified policy statement. |
| Telemetry | Static review and prior security audit found no telemetry SDK/reporting path. | No telemetry recipient/path found in current code. | Not applicable. | “No telemetry” is supported by static inspection only, not live egress capture. |

## Retention and deletion comparison

| Intended statement in data/compliance design | Implementation evidence | Audit result |
|---|---|---|
| Nightly backend purge of expired/used auth tokens and old security events | Repository methods exist for email/reset/refresh token and security-event deletion. Search found no callers or scheduled retention component; the only `@Scheduled` job is the account-deletion job. | **Bug:** stored rows can outlive the stated periods indefinitely while an account remains. |
| Unverified accounts purged after 7 days | No scheduled purge/query caller found. | **Bug:** do not promise a 7-day purge until implemented and tested. |
| Cancelled deletion requests purged after 90 days; completed deletion trace retained 3 years | No request-retention job found. Cancelled record retains user/IP; completed record retains public UUID and timestamps after IP/user link are cleared. | **Bug:** cancelled personal data may persist indefinitely; completed trace is pseudonymous, not proven anonymous, and has no enforced expiry. |
| Account deletion clears backend account data; extension data is separately cleared by user | Backend deletion job handles grace-period deletion and database cascades. UI explicitly says local Kite keys, journal and market data remain and should be cleared separately. | Backend/local separation is disclosed in UI. However, the local clear action is incomplete (see bug register). |
| Local settings expose retention days and local stores are pruned | Instrument loader prunes only instrument dates using fixed config `keepDays`; `market.retentionDays` is stored/displayed but not read by the loader. No cleanup was found for snapshot/journal/alert/AI stores. | **Bug:** retention setting is ineffective; do not claim those stores are automatically pruned. |
| “Clear local data” removes local app data but preserves encrypted Kite credentials | `clearLocalMarketData()` only calls `indexedDB.deleteDatabase('optionchain')`; it leaves extension-origin `localStorage` and all `chrome.storage.local` keys, including refresh token, user summary, AI settings/usage, vault blobs/settings. | **Bug:** the apparent deletion scope does not match the data-design promise or user expectation. |
| Consent is proof of notice acceptance | `consents` captures TERMS/PRIVACY version/time plus IP/UA, but is cascaded on account deletion. The actual policy text is absent. | **Mismatch:** no policy can be shown at acceptance; retention of proof after deletion is undecided and current behavior deletes it. |

## Bug register

| ID | Priority | Bug / evidence | Required resolution before policy sign-off |
|---|---|---|---|
| PRIV-01 | P1 / release blocker | No published policy content or link exists in this checkout, while [registration](../extension/src/sidepanel/account/AuthScreens.tsx:135) requires acceptance of a configured version. [LEG-02](../../research-paper-backend/docs/REQUIREMENT_ANALYSIS.md#leg-02-privacy-policy) remains pending. | Publish and owner/lawyer-review the document; make the accepted version openable from registration/settings and keep deployed content/version in sync. |
| PRIV-02 | P1 | Backend token/security-event retention and unverified-user purge are specified but not invoked. Only [account deletion](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/service/account/DeletionJob.java:32) is scheduled; token purge methods such as [this repository method](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/repo/EmailVerificationTokenRepository.java:45) have no caller. | Implement bounded, monitored retention jobs for each promised table; test cutoff boundaries and record failure behavior before claiming periods. |
| PRIV-03 | P1 | [“Clear local data”](../extension/src/options/App.tsx:21) deletes only IndexedDB while preference/acknowledgement values and `chrome.storage.local` data remain. | Define the exact deletion scope, implement it without deleting vault credentials unless explicitly selected, and update confirmation/result text and tests. |
| PRIV-04 | P1 | `market.retentionDays` is saved in [settings](../extension/src/core/settings.ts:12) but unused; instrument retention uses fixed [Kite config](../extension/src/config/kiteConfig.ts:196). Other IndexedDB stores have no cleanup code. | Wire each retention control to its data store or remove/disable unsupported controls; test actual deletion. |
| PRIV-05 | P2 | [Cancelled deletion rows](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/domain/DeletionRequest.java:84) retain account ID and IP beyond the designed 90 days; completed rows retain a unique public ID and timestamps with no 3-year purge. | Implement distinct cancelled/completed retention rules; treat the residual completed UUID/timestamps as pseudonymous unless re-identification risk is assessed. |
| PRIV-06 | P2 | “Visitors without an account give us no personal data” in compliance design is too broad: unauthenticated flows receive request email/IP; [registration rate-limit keys](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/security/ratelimit/RateLimiter.java:24) can hold the IP and normalized email in process memory. | Qualify the statement; describe transient request/rate-limit processing and distinguish persistent account creation from unauthenticated requests. |
| PRIV-07 | P2 | The [data design](./DATA_DESIGN.md) maps preferences/onboarding/disclaimer to `chrome.storage.local`, while current [app settings](../extension/src/options/App.tsx:58), acknowledgement, and selector preferences use extension-origin `localStorage`; storage key names also differ from the design. | Correct the inventory and ensure the privacy policy describes actual storage and deletion behavior. |
| PRIV-08 | P2 | AI opt-in is local-only; the free-text user question goes to Google and can contain personal data even though the generated market context excludes account identity. SMTP and hosting/backup providers/regions are unresolved. | Identify processors/regions and retention; explain exactly what is sent to Google/email vendors, warn against entering personal data, and complete legal review of processing basis. |
| PRIV-09 | P2 | [Consent rows](../../research-paper-backend/backend/src/main/resources/db/migration/V3__create_consents.sql) store IP and user-agent, but no policy text/purpose mapping is captured; deletion cascades those records. The schema records acceptance, not a validated lawful basis for each processing purpose. | Decide/document purpose-specific lawful bases with counsel and decide whether/how long consent evidence survives deletion; reflect actual behavior in policy and schema. |
| PRIV-10 | P2 | [Registration](../../research-paper-backend/backend/src/main/java/com/theuns/optionchain/service/auth/RegistrationService.java:110) creates consent rows only for a newly created account; no current-account consent renewal path was found when configured document versions change. | Define and implement re-acceptance/version enforcement for existing accounts before claiming all active users accepted the current policy/terms. |

## Lawful-basis / consent-row status

The current row supports only: **which document type and version the user
accepted, when, and the IP/user-agent observed at registration**. It does not
record a purpose, processor, legal basis, withdrawal, or policy URL/content
hash. Separate AI enablement/warning acknowledgement timestamps are stored
locally and are not server-side consent evidence. Transactional email is
described in compliance docs as needed to provide requested account/security
functions; no marketing consent exists. These descriptions are not a legal
opinion or confirmation of a lawful basis under applicable law.

## Validation and limits

- Reviewed current Flyway migrations, relevant repositories/services, extension
  storage wrappers/schemas, IndexedDB callers, local-data UI, registration
  consent UI, and both copies of the data/compliance design.
- `@Scheduled` and repository-purge call-site searches confirmed the retention
  gaps above.
- No published privacy policy, production deployment settings, vendor
  contracts, mail provider, backup configuration, or live network capture was
  available. No legal basis, data residency, or vendor deletion claim is
  certified by this audit.
- No implementation changes were made in this audit step; the listed
  mismatches are recorded as privacy bugs for resolution before policy
  approval.
