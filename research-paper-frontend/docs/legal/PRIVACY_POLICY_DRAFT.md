# PRIVACY POLICY DRAFT

> **DRAFT - requires review by a qualified professional**
>
> Ye draft information ke liye hai. Publish, sign-off ya user-facing notice ke
> roop mein use karne se pehle India-qualified privacy lawyer aur project owner
> ko har contact detail, retention period, processor, legal basis aur deployment
> fact verify karna hoga.

**Draft effective date:** [INSERT AFTER LEGAL REVIEW]

**Controller/Publisher:** [INSERT LEGAL ENTITY/INDIVIDUAL NAME]
**Registered address:** [INSERT]
**Privacy/grievance contact:** [INSERT EMAIL]

## 1. Product scope

Option Chain Learning Tool Chrome extension aur uska optional account backend
provide karta hai. Extension Zerodha Kite Connect ke data aur Google Gemini
AI ke optional integration ke saath educational option-chain analytics show
karta hai.

Hum Kite, NSE, BSE, Google ya Zerodha ke data controller nahi hain aur in
providers ke applicable terms independent hain.

## 2. Data stored locally in browser

Without a server account, following data can exist only in the user's browser
profile:

- Kite API key aur API secret, encrypted vault blob me
- Gemini API key, encrypted vault blob me
- Kite access/session state aur access token
- Instruments, quotes, OI snapshots, option-chain data and analytics
- Paper journal entries, notes aur locally stored alert history
- Preferences, onboarding/disclaimer acknowledgements aur AI settings
- AI usage counters and, if enabled, chat/history records

The vault uses browser encryption; it does not mean the passphrase or keys are
recoverable by us. A forgotten passphrase and browser profile removal can make
data unavailable.

Kite/Gemini credentials, Kite request/access tokens, prompts, AI answers and
market data are not sent to this project's backend under the A1 boundary.

## 3. Optional account data

If the user creates an account, the backend may process:

- email address and normalized email
- optional display name
- password hash
- email verification and password-reset records
- account status and verification timestamps
- refresh/session metadata, IP address and user-agent summary
- security events
- terms/privacy acceptance version and acceptance timestamp
- deletion/export requests
- allow-listed preferences when sync is enabled

Raw passwords and authentication tokens are not stored in plain text. The
account backend is not intended to receive Kite API credentials, Gemini API
keys, raw market data or journal entries.

## 4. AI processing

When AI is enabled, the browser can send a generated analytics context and the
user's question directly to Google Gemini using the user's API key.

The context is designed to exclude account identity and journal data. However,
free-text questions may contain personal or confidential information. Users
must not submit such data.

Unpaid/free Gemini usage may permit Google to use submitted content and
responses for product development/improvement and human review, subject to
Google's then-current terms. Paid-billing terms may differ. The current terms
must be linked and reviewed at release:
https://ai.google.dev/gemini-api/terms

Google processes the request under the user's selected Google account/API
project and Google's terms. Google's retention, region and training controls
must be confirmed before publication.

## 5. Kite processing

When the user connects Kite, browser code contacts Kite Connect endpoints
directly using the user's credentials. Kite processes login and market-data
requests under the user's own Zerodha/Kite relationship and terms.

The tool does not place orders and does not add Kite account data to this
project's account backend.

## 6. Email and service providers

The backend may send account verification, reset and security emails through
configured SMTP. SMTP/hosting provider, region and retention are
[INSERT AFTER DEPLOYMENT].

No analytics SDK or telemetry reporting path was found in static source review.
This is not a claim of live-network verification.

## 7. Cookies and browser technologies

[STATE WHETHER ACCOUNT LANDING PAGES SET COOKIES]. Chrome local/session storage
and IndexedDB may be used for account state, encrypted credentials, preferences,
market data and user-entered records.

## 8. Retention

Draft retention statements must not be published before implementation is
verified. Intended periods:

- account deletion grace period: 7 days
- expired/used verification and reset tokens: [INSERT IMPLEMENTED PERIOD]
- security events: [INSERT IMPLEMENTED PERIOD]
- cancelled deletion requests: [INSERT IMPLEMENTED PERIOD]
- completed deletion trace: [INSERT LEGALLY REVIEWED PERIOD]
- browser data: until changed, cleared or extension/browser profile removed
- backup copies: [INSERT BACKUP ROTATION AND RESTORE POLICY]

Current source review has identified retention and local-clear limitations.
Those limitations must be corrected or accurately disclosed before release.

## 9. Sharing and disclosure

We do not sell personal data. Data may be disclosed:

- to Google only for an user-enabled AI request
- to Kite/Zerodha only for login/market-data operations initiated by the user
- to an SMTP provider for required account/security email
- to hosting/database/backup providers under a written deployment arrangement
- if required by applicable law or a valid lawful request

Exact processor identity, region and data-processing terms are
[INSERT].

## 10. Security

We use HTTPS in production, browser vault encryption, scoped account APIs,
authentication controls and secret redaction. No internet service can be
guaranteed completely secure. User passphrases, API keys and browser-profile
security remain the user's responsibility.

## 11. DPDP rights - to confirm with counsel

Subject to Indian law and legal review, users may request:

- access to account information
- correction of account information
- erasure/deletion of account data
- export of account data
- withdrawal of optional sync/AI consent where processing is consent-based
- correction of grievance/redressal issues

Use [INSERT PRIVACY EMAIL]. Identity verification may be required. Some records
may remain where a legal exception or retention requirement applies.

## 12. Children

[INSERT AGE RESTRICTION AFTER PROFESSIONAL REVIEW]. The service is not intended
for unsupervised children.

## 13. Changes

Material changes require a new effective date and version. Existing accounts
will receive an appropriate notice/re-consent flow where legally required.

## 14. Contact and grievance

Privacy questions or deletion requests:

- Email: [INSERT]
- Response window: [INSERT LEGALLY REVIEWED WINDOW]
- Address: [INSERT]
