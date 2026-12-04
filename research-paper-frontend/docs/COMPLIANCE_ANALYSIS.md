# Compliance Analysis

Step 0.4 - 2026-11-28. This is an engineering analysis, NOT legal advice. The
agent draws no legal conclusions; it lists what the sources say, how the design
responds, and what the owner (and a lawyer) must decide. Facts come from
docs/EXTERNAL_FACTS.md; anything else is marked NOT VERIFIED.

Decision IDs: D6 and D7 are the owner's Part F decisions (Part F not yet given
to the agent). U-numbers are this project's open questions.

## 1. Summary

| Area | Position | Open decision |
|---|---|---|
| Kite Connect terms | Design follows the official API docs (A2, A3); the Kite Connect terms of use themselves have NOT been read. | U-21 |
| Exchange data vending | Design avoids redistribution: each user's data goes only from their broker to their own browser. Argument not yet checked against exchange/Kite terms. | U-21, U-22 |
| Chrome Web Store | Limited Use, single purpose, narrow permissions, no remote code - design complies on paper. No content script in first release (ADR-008). | - |
| Gemini terms | Sending Kite-derived numbers to Google: unclear under Kite/exchange terms. | **D6** |
| DPDP Act 2023 | Consent, export, deletion, grievance and breach features specified; detailed Rules NOT VERIFIED. | U-8, U-23 |
| SEBI | Research-analyst definitions, finfluencer rules and the 30-day education data lag create real questions for a live "stance" label and AI explanations. | **D7**, U-10, U-15 |
| Email | Transactional only; no marketing mail. | - |

## 2. Kite Connect terms

**What we know (EXTERNAL_FACTS A, official pages):**
- Live and historical data require the paid Connect plan, bought by each user for their own app.
- Each api_key belongs to the user who created the app; the session belongs to that user's Kite login.
- Zerodha warns never to embed the api_secret in a client-side app. Owner accepted per-user encrypted storage (ADR-001), with a follow-up to ask Zerodha.
- Rate limits: quote 1/s, historical 3/s, others 10/s.
- enctoken appears in the token response; the product must discard it (A2).

**Design response:**
| Topic | How the design complies |
|---|---|
| Official API only | A2; no scraping of kite.zerodha.com; no content script in the first release (ADR-008). |
| No orders | A3; Buy/Sell only opens Kite's basket window where the user confirms (UI-11). |
| Own key per user | KITE-01 wizard; we never supply a shared api_key. |
| Rate limits | Client-side limiter with config values (T-X-01). |
| Secret handling | ADR-001 vault; Zerodha confirmation pending. |

**Not verified / open:**
- **U-21:** The Kite Connect terms of use (developer agreement) have not been read. Questions: may a third-party tool use a user's own Connect app on that user's behalf? Any restriction on displaying, storing or transmitting data (to Google, to our backend journal, to CSV)? Owner to paste the terms page.

## 3. Exchange data-vending constraints

**Why the client-side-only architecture is designed to avoid data vending
(reasoning, NOT VERIFIED against the actual licence texts):**
1. The user buys data access from their broker (Kite Connect plan) under the user's own agreement.
2. Data flows only: exchange -> Zerodha -> the user's browser. Our servers never receive, store, cache or forward market data (A1).
3. We do not sell, aggregate across users, or display one user's data to another.
4. Derived analytics (PCR, max pain, etc.) are computed on the user's device for that user only.

**Where the design touches the boundary:**

| Item | Concern | Treatment |
|---|---|---|
| Journal (ADR-006) | Contains user-entered prices. | Stays in the browser only; no backend copy (A1 unchanged). |
| AI (Gemini) | Kite-derived numbers are sent to a third party (Google). | **D6** - see section 5. |
| CSV export (EXT-06, proposed) | Export of market data to a file. | Proposed only; check terms before approving. |
| Screenshots / sharing features | Not planned. | Do not add without review. |
| A future hosted/shared view | Would be redistribution. | Not allowed under A1. |

**Open:** **U-22** - Do NSE/BSE data policies (via Zerodha's terms) restrict a
third-party tool displaying real-time data to the subscriber, or derived
analytics? Owner/lawyer to confirm with Zerodha's terms and exchange data policies.

## 4. Chrome Web Store

**Facts (EXTERNAL_FACTS D, search-snippet strength):** Limited Use policy;
financial data counts as sensitive user data with additional policies; single
purpose; narrowest permissions; no remote code.

| Requirement | Design response | Refs |
|---|---|---|
| Single purpose | "Educational option-chain analytics for your own Kite account." AI, alerts, journal are part of that purpose. | LEG-04 |
| Limited Use | User data used only for the features shown; no ads, no sale, no credit use; no human access except with consent or for security/legal reasons. | LEG-04 |
| In-product disclosure + consent | Onboarding (UI-07) shows what stays local, what goes to Kite, Google (if AI enabled) and our backend (if account/sync used); consent before collection. Listing text alone is not enough. | UI-07, LEG-02 |
| Privacy policy | Published, matches actual flows (LEG-02). | LEG-02 |
| Narrow permissions | Each permission justified (LEG-05); `offscreen` per ADR-005; no kite.zerodha.com host permission in the first release (ADR-008). | F6, LEG-05 |
| No remote code | Bundle everything; Kite Publisher JS not used (EXTERNAL_FACTS A); remote kill-switch flag would be data only (U-12). | F6, AI-08 |
| Financial-extension extras | No trading-specific requirement found (search). | NOT VERIFIED - re-check full policy page before submission |

## 5. Gemini terms and Kite-derived data (D6)

**Facts (EXTERNAL_FACTS C):** free-tier content may be used to improve Google
products and may be human-reviewed (2025 terms; 2026 wording not fully seen);
paid tier is not used for improvement; "paid" requires a Cloud project with
active billing.

**The question (D6):** When a user enables AI, the extension sends Kite-derived
numbers (OI, PCR, prices, levels) to Google. Is that allowed under:
1. Kite Connect terms (U-21), and
2. exchange data policies (U-22), especially on the free tier where Google may use the content?

**Status: UNCLEAR -> D6 (owner decision).**

**Design until D6 is decided:**
- AI is off by default; enabling requires the free-tier warning (AI-01).
- Prompts carry aggregated metrics and a compact summary, not the raw chain `[TA]`.
- A setting to exclude raw prices from prompts (metrics only) `[TA]`.
- Kill switch (AI-08).
- Option for D6: allow AI only with a paid-tier key, or only metrics without prices.

## 6. DPDP Act 2023

**Facts (EXTERNAL_FACTS E, owner PART C - principle level):** user accounts need
consent records, data export, deletion and breach duties. The DPDP Rules
(timelines, breach-notice deadlines, consent-manager details) are NOT VERIFIED.

| Duty | Design response | Refs |
|---|---|---|
| Notice + consent | Privacy notice shown before account creation; consent recorded with version + timestamp (ACC-17). Visitors without an account give us no personal data (ADR-003). | ACC-17, LEG-02 |
| Purpose limitation / minimisation | Backend stores only account data, prefs, consent, security events. Journal stays in the browser (ADR-006). No Kite or Gemini data (A1). No telemetry. | A1, ADR-003, ADR-004 |
| Access / export | ACC-16 machine-readable export. | ACC-16 |
| Correction | Profile and email change (ACC-09, ACC-12). | ACC-09, ACC-12 |
| Erasure | ACC-15 delete account; retention exceptions U-8. | ACC-15, U-8 |
| Withdrawal of consent | Deleting the account ends processing; prefs sync can be switched off. | ACC-15, ADV-05 |
| Grievance redressal | Contact point for privacy complaints in the privacy policy `[TA]`. | LEG-02 |
| Breach duties | Breach response runbook: detect (security-event log, alerts), contain, notify affected users and the authority within the legally required time (NOT VERIFIED - U-23). | OPS-01, ACC-14 |
| Security safeguards | SECURITY_ANALYSIS.md mitigations. | - |
| Children's data | Product is for trading-account holders; age requirement in terms `[TA]`; exact DPDP rules for children NOT VERIFIED (U-23). | LEG-03 |
| Data location / processors | Hosting and email provider choices (U-11, U-9) must be listed as processors. | U-9, U-11 |

**Open:** **U-23** - DPDP Rules details: breach-notification deadlines, children's
data rules, grievance timelines, consent-manager requirements. Owner/lawyer to
confirm current Rules text.

## 7. SEBI wording questions (D7)

**Facts (EXTERNAL_FACTS E, secondary sources):**
- RA Regulations: "research report" includes analysis, recommendations or opinions on securities; SEBI FAQ excludes "comments on general trends in the securities market". No education exemption found.
- 2024 amendment ties "research analyst" to services "for consideration" (exact text not seen).
- Finfluencer rules: regulated entities may not associate with unregistered persons giving advice/recommendations or performance claims; education is excluded only if it does neither.
- Education data lag: persons "solely engaged in education" may not use price data from the last 30 days (circular 08-May-2026, effective 01-Jul-2026; previously 3 months).
- AI disclosure duties found only for registered IAs/RAs.

**Product features at risk and current safeguards:**

| Feature | Question | Current safeguard |
|---|---|---|
| Market-stance label (ANA-06) | Could "OI leans bearish" be an "opinion"/recommendation? | Rule-based, reasons shown, no buy/sell words, disclaimer, banned-phrase test. |
| S/R levels, max pain (ANA-02, ANA-05) | Could levels read as price targets? | Labelled "OI-based levels", not predictions. |
| AI explanations / Q&A (AI-02..05) | Could answers be advice? | Guardrails + post-filter + refusal of advice requests. |
| "Educational" + live data | Does the 30-day lag apply to a software tool that shows each user their own live broker data? | Open - U-15. |
| Paid tier (future) | Does charging make it research "for consideration"? | No paid tier decided. |
| Read-only broker API use | Does the retail algo framework (from 01-Apr-2026) apply to data-only use? | No orders ever (A3). Open. |

**Status: D7 (owner decision, with legal review).** Until D7 is answered:
- No buy/sell/hold words, no targets, no performance claims anywhere (A4).
- Stance wording limited to descriptive data statements.
- Do not market the product as "advice", "tips" or "signals" `[TA]`.
- No public release before D7 is decided.

## 8. Email consent

| Email type | Basis | Rule |
|---|---|---|
| Verification, password reset, email change, security alerts, account deletion confirmation | Needed to run the account the user asked for (transactional) | Sent only to the account's address; no marketing content inside. |
| Marketing / newsletters | Not planned | Would need separate opt-in consent, easy unsubscribe, and an update to the privacy policy. Not allowed without owner approval. |
| Sender authentication | SPF/DKIM/DMARC (T-MAIL-04) | Depends on provider (U-9). |

## 9. Open decisions from this analysis

| ID | Question | Blocks |
|---|---|---|
| **D6** | May Kite-derived numbers be sent to Google Gemini (free and/or paid tier)? | AI phase |
| **D7** | SEBI: permitted wording for stance/levels/AI; applicability of RA rules, finfluencer rules and the 30-day education lag. | Public release; ANA-06; AI |
| U-21 | Kite Connect terms of use: third-party tool use, storage, transmission rules. | Phase 4, D6 |
| U-22 | Exchange data policies for display and derived analytics to the subscriber. | Public release |
| U-23 | DPDP Rules details (breach deadlines, children, grievance timelines). | Backend accounts release |
