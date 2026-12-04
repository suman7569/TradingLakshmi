# Frontend (Extension UI) Design

Step 1.7 - 2026-11-29. Surfaces, screen inventory with wireframes, state
matrix, chain-table specification, theme tokens and accessibility.
Contracts used by these screens (backend endpoints, extension messages) are in
API_CONTRACTS.md. Requirement mapping for both documents: API_CONTRACTS.md
section 6.

Inputs: REQUIREMENT_ANALYSIS (UI-01..11 and every group), SYSTEM_DESIGN,
AUTH_DESIGN, KITE_INTEGRATION_DESIGN, ANALYTICS_DESIGN, AI_DESIGN, DATA_DESIGN,
ADR-003 (account optional), ADR-008 (no Kite-page content script), ADR-009
(React 18 + Vite + TS), ADR-012 (zustand + TanStack Query).

Tags: `[TA]` technical assumption, `[UBD]`, `[PI]`, `NOT VERIFIED`.

**Plain-language note for the owner.** An extension has several separate
"pages" (contexts). Think of each as a separate Spring Boot web module served
from the same jar: they share code but each runs in its own process and talks
to the others only through messages (API_CONTRACTS section 5).

## 1. Surfaces

| Surface | What it is | Contents | Why |
|---|---|---|---|
| **Side panel** (`sidepanel.html`) | Chrome's panel docked beside the page; stays open while the user browses | **The main app:** dashboard, account, Kite wizard, vault unlock, AI, alerts, journal | Room for a table; stays open next to Kite's own site (EF-D side panel, Chrome 114+) |
| **Popup** (`popup.html`) | Small window from the toolbar icon | Status only: Kite connection, market status, vault lock state, signed-in account; buttons **Open app** (calls `chrome.sidePanel.open()` with the click as the user gesture, Chrome 116+, EF-D), **Lock vault**, **Reconnect** | Quick glance. Because the action has a popup, the toolbar click opens the popup, not the panel (`openPanelOnActionClick` is not used) `[TA]` |
| **Options page** (`options.html`) | Full browser tab | Settings (section 3.10) and About/Disclaimer, Privacy | Long forms are easier in a tab; reachable from chrome://extensions |
| **Order hand-off page** (`order-handoff.html`) | Bundled tab page | Review prefilled basket, **Open in Kite** button (KITE_INTEGRATION_DESIGN 7) | Form POST needs a top-level page |
| **Content script** | Code injected into a web page | **None in the first release** (ADR-008). "Optional helpers only" (ADV-08) may return later behind an ADR | Owner rule + ADR-008 |
| Offscreen document | Invisible page | WebSocket, workers (no UI) | ADR-005 |

Minimum Chrome version: 116 (side panel open from popup, WebSocket keepalive -
EF-D) `[TA]`.

## 2. Navigation map

```
Popup ──Open app──► Side panel
                     ├─ first run ─► Onboarding tour ─► Welcome
                     ├─ Welcome ─► (optional) Register / Login ─► Kite wizard ─► Dashboard
                     ├─ Vault locked ─► Vault unlock ─► Dashboard
                     └─ Dashboard [tabs: Chain | Charts | AI | Alerts | Journal]
                          ├─ status bar ─► Reconnect / Unlock / Sign in
                          └─ menu ─► Account · Settings (options page) · About/Disclaimer
Landing pages (backend origin, outside the extension): verify email, reset password, confirm email
```

## 3. Screen inventory and wireframes

Side panel width assumed 360-420 px `[TA]`; wireframes are drawn at ~56
characters. `[ ]` = button, `( )` = radio, `[x]` = checkbox, `▾` = select.

### 3.1 Welcome (UI-07, ADR-003)

```
┌──────────────────────────────────────────────────────┐
│  Option Chain Learning Tool                          │
│  Learn to read option chains with your own Kite      │
│  data. Educational only. This tool never places      │
│  orders and gives no buy/sell advice.                │
│                                                      │
│  [x] I have read the disclaimer  (read it)           │
│                                                      │
│  [ Set up Kite connection ]   (primary)              │
│  [ Sign in ]  [ Create account ]   (optional)        │
│  Account only syncs preferences. Everything else     │
│  works without one.                                  │
└──────────────────────────────────────────────────────┘
```

### 3.2 Register (ACC-01, ACC-17)

```
┌──────────────────────────────────────────────────────┐
│ ← Create account                                     │
│ Email            [______________________________]    │
│ Password         [______________________] [show]     │
│                  ███████░░░ strength: good (advice)  │
│                  12-128 characters. Spaces allowed.  │
│ Display name     [________________] (optional)       │
│ [ ] I accept the Terms (v2026-11-01)  (read)         │
│ [ ] I accept the Privacy Policy (v2026-11-01) (read) │
│ [ Create account ]                                   │
│ Already have one? Sign in                            │
└──────────────────────────────────────────────────────┘
```
Versions come from `GET /api/v1/legal/versions`. Errors inline per field
(problem+json `errors[]`).

### 3.3 Verify-email notice (ACC-02)

```
┌──────────────────────────────────────────────────────┐
│ Check your inbox                                     │
│ If this email can be used, we sent a link to         │
│ a•••@example.com. Open it and press Confirm.         │
│ [ I've verified - continue ]                         │
│ [ Resend link ]   (available again in 0:59)          │
│ Wrong address? Start again                           │
└──────────────────────────────────────────────────────┘
```
Re-checks automatically when the panel regains focus (AUTH_DESIGN 3).

### 3.4 Login, MFA step (ACC-03, ACC-10, ACC-11)

```
┌──────────────────────────────────────────────────────┐
│ ← Sign in                                            │
│ Email     [______________________________]           │
│ Password  [______________________] [show]            │
│ [ Sign in ]                    Forgot password?      │
│ ───────────── or ─────────────                       │
│ [ G  Continue with Google ]   (if enabled, U-6)      │
└──────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────┐
│ Two-step verification                                │
│ Code from your authenticator app  [ _ _ _ _ _ _ ]    │
│ [ Verify ]        Use a recovery code instead        │
│ Expires in 4:32                                      │
└──────────────────────────────────────────────────────┘
```

### 3.5 Forgot / reset password (ACC-06, ACC-07)

```
┌──────────────────────────────────────────────────────┐
│ ← Reset password                                     │
│ Email  [______________________________]              │
│ [ Send reset link ]                                  │
│ → "If an account exists, we sent a link." (always)   │
└──────────────────────────────────────────────────────┘
Landing page (backend origin): New password [___] Repeat [___] [ Save ]
```

### 3.6 Account (ACC-08, -09, -12..-16, ADV-05)

```
┌──────────────────────────────────────────────────────┐
│ ← Account                        Signed in as Asha   │
│ PROFILE  Display name [Asha_______] [Save]           │
│          Email a•••@example.com  [Change]            │
│ SECURITY Password [Change]   2-step: Off [Turn on]   │
│          Google: not linked [Link]                   │
│ SYNC     [x] Sync preferences to my account          │
│ SESSIONS                                             │
│  ● Chrome on Windows  (this device) last used now    │
│  ○ Chrome on Mac      last used 2 days ago [Sign out]│
│  [ Sign out all other devices ]                      │
│ SECURITY EVENTS                                      │
│  29 Nov 10:02  Signed in      203.0.113.x            │
│  28 Nov 21:15  Password changed                      │
│  [ Load more ]                                       │
│ DANGER ZONE  (red outline)                           │
│  [ Download my data ]  (asks for password if needed) │
│  [ Delete account ]                                  │
└──────────────────────────────────────────────────────┘
Delete dialog: "This deletes your account and synced preferences.
 Your Kite keys, journal and market data stay in this browser; clear
 them separately in Settings." Password [___] (+ code) Type DELETE [___]
 [ Delete permanently ]
```

### 3.7 Kite wizard (KITE-01, 5 steps; KITE_INTEGRATION_DESIGN 1.4)

```
Step 1/5 What this is ─ educational, read-only, never places orders [Next]
Step 2/5 Plan check
┌──────────────────────────────────────────────────────┐
│ Live prices need a paid Kite Connect app (about      │
│ Rs {price}/month per app as of {date} - check        │
│ current price ↗). The free Personal plan has no      │
│ live data.   ( ) I have a Connect app  ( ) Not yet   │
└──────────────────────────────────────────────────────┘
Step 3/5 Create the app on developers.kite.trade
┌──────────────────────────────────────────────────────┐
│ Redirect URL (paste exactly):                        │
│ https://abcd…mnop.chromiumapp.org/        [ Copy ]   │
│ IP field: required by the console; see note ⓘ       │
└──────────────────────────────────────────────────────┘
Step 4/5 Keys + passphrase
┌──────────────────────────────────────────────────────┐
│ API key     [________________]                       │
│ API secret  [••••••••••••••••] [show]                │
│ Passphrase  [________________]  Repeat [__________]  │
│ ⚠ We cannot recover your passphrase. If you forget   │
│   it you will re-enter your Kite keys.               │
│ ⓘ Where your secret lives (plain explanation)        │
└──────────────────────────────────────────────────────┘
Step 5/5 Connect   [ Connect to Kite ]  → Kite login window
```

### 3.8 Vault unlock (KITE-02)

```
┌──────────────────────────────────────────────────────┐
│ 🔒 Vault locked                                      │
│ Passphrase [______________________]  [ Unlock ]      │
│ Wrong passphrase. 2 tries before a short wait.       │
│ Forgot passphrase? → Reset vault (explains loss)     │
└──────────────────────────────────────────────────────┘
```

### 3.9 Dashboard (UI-01..05, ANA-*, AI-*, ADV-03, ADV-04)

```
┌──────────────────────────────────────────────────────┐
│ NIFTY ▾   Exp 02-Dec ▾   Window ±10 ▾   [⋮ menu]     │
├──────────────────────────────────────────────────────┤
│ ● Live  Spot 24,512.35 ▲+0.42%  as of 11:10:05  OPEN │  ← status bar
├──────────────────────────────────────────────────────┤
│ [Chain] [Charts] [AI] [Alerts] [Journal]             │  ← tabs
├──────────────────────────────────────────────────────┤
│ PCR OI 1.12 · PCR Vol 0.94 · Max pain 24,500         │  ← analytics cards
│ Support 24,400 · 24,300  Resistance 24,700 · 24,800  │    (scroll on narrow)
│ OI data reading: Strong ⓘ   (not advice)             │
├──────────────────────────────────────────────────────┤
│        CALLS            │STRIKE│        PUTS         │
│ OI   ΔOI  Tag LTP  Chg% │      │Chg% LTP Tag ΔOI  OI │
│ ▇▇▇ +12k  LB  210 +4.1% │24400 │-3.2% 95 SB +30k ▇▇▇▇│
│ ▇▇  +8k   SB  150 -2.0% │24450 │+1.1%118 N  +5k  ▇▇▇ │
│ ════════════════ spot 24,512 ═══════════════════════ │
│ ▇▇▇▇ +40k SB  98  -6.3% │24500◆│+5.2%140 LB +2k  ▇▇  │  ← ATM row
│ …                                                    │
├──────────────────────────────────────────────────────┤
│ Educational only. Not investment advice. (details)   │
└──────────────────────────────────────────────────────┘
```

Tabs:
- **Chain** - section 5 table + analytics cards; row action menu: Explain
  (AI-03 for that strike's metrics), Buy/Sell in Kite (UI-11).
- **Charts** (UI-05) - OI by strike (bars CE/PE), OI change by strike, PCR and
  max pain over the day (from `oi_snapshots`), payout curve (ANA-02),
  payoff builder (ADV-02). Every chart has a data-table alternative (UI-09).
- **AI** (AI-02..05) - buttons Explain chain / What changed (15/30/60 ▾),
  question box, streamed answer card with disclaimer, usage meter, kill switch.
  Disabled state explains how to enable (AI-01).
- **Alerts** (ADV-03) - rule list, add rule form, fired log.
- **Journal** (ADV-04) - "PAPER" entries, P&L, export/import file.

### 3.10 Settings (options page; UI-06, UI-10, AI-01/07/08, KITE-06/07)

```
┌───────────────────────────────────────────────────────────────┐
│ Settings                                                      │
│ KITE      Status: Connected as AB1234  [Disconnect] [Test]    │
│           Vault: unlocked  [Lock now]  Auto-lock 60 min ▾     │
│           [Forget Kite keys…]  [Reset vault…]                 │
│ AI        [ ] Enable AI explanations  (opens free-tier notice)│
│           Key ••••3f9a [Change] [Remove]   Model [gemini-…]   │
│           Daily cap [100]  Tokens/day [200000]  Kill switch ◉ │
│           [x] Leave prices out of AI requests                 │
│ DISPLAY   Theme (●) System ( ) Light ( ) Dark                 │
│           Columns: [x]OI [x]ΔOI [x]Tag [x]Vol [x]LTP [x]Chg%  │
│           [x] Flash cells on change   Density: Comfortable ▾  │
│ ACCOUNT   Signed in as a•••@example.com  [Open account]       │
│ DATA      [Export journal] [Clear local market data]          │
│           [Clear all local data…]                             │
│ LEGAL     Disclaimer · Privacy · Terms · Limited Use · About  │
└───────────────────────────────────────────────────────────────┘
```

### 3.11 About / Disclaimer (LEG-01..05)

Product purpose, version, disclaimer (versioned text, U-10), what data goes
where (from DATA_DESIGN section 0 and 5, plain language), Limited Use
statement, licences of bundled libraries, permissions and why
(PERMISSIONS_JUSTIFICATION.md content).

### 3.12 Onboarding tour (UI-07)

4 cards, skippable, shown once (`storage.local onboarding.completedAt`):
1. "This tool explains option-chain data. It never places orders."
2. "Your Kite and Gemini keys stay encrypted in this browser."
3. "Status bar: green = live, amber = delayed/stale, grey = market closed."
4. "Accept the disclaimer to continue." -> Welcome.

### 3.13 Popup

```
┌────────────────────────────────┐
│ Kite: ● Connected (AB1234)     │
│ Market: OPEN · as of 11:10     │
│ Vault: 🔓 unlocked  [Lock]     │
│ Account: Asha (synced)         │
│ [ Open app ]                   │
└────────────────────────────────┘
```

### 3.14 Order hand-off page (UI-11)

```
┌───────────────────────────────────────────────────────┐
│ Review in Kite                                        │
│ BUY  NIFTY 02-Dec 24500 CE  1 lot (75)  LIMIT 98.00   │
│ You will review, change or cancel this in Kite and    │
│ place it yourself. This tool never places orders.     │
│ [ Open in Kite ]     [ Cancel ]                       │
└───────────────────────────────────────────────────────┘
```

## 4. State matrix (UI-08)

### 4.1 State definitions and precedence

When several apply, the **highest** row decides the main banner; lower states
are listed as secondary chips (UI-08 rule) `[TA]`.

| Prio | State | Detected from | Banner (one line) | Action button |
|---|---|---|---|---|
| 1 | **offline** | `navigator.onLine === false` / network errors | "You are offline. Showing saved data." | - |
| 2 | **vault-locked** | `kite.status` LOCKED, no session | "Vault locked." | Unlock |
| 3 | **kite-expired** | `kite.status` EXPIRED | "Kite session ended (daily at 6 AM or logged out elsewhere)." | Reconnect |
| 4 | **disconnected** | `kite.status` DISCONNECTED / NO_VAULT | "Kite not connected." | Connect / Set up |
| 5 | **error** | ERROR state or screen-level failure | Specific message (API_CONTRACTS 4 / KITE error map) | Retry |
| 6 | **holiday** | MKT-07 HOLIDAY/WEEKEND | "Market holiday: {name}. Showing last session." | - |
| 7 | **market-closed** | MKT-07 CLOSED / POST_CLOSE | "Market closed. Data as of {time}." | - |
| 8 | **pre-open** | MKT-07 PRE_OPEN / PRE_LOAD | "Pre-open. Regular trading starts {time}." | - |
| 9 | **stale** | MKT-08 (connection stale while OPEN) | "Live data delayed ({age})." | Reconnect live data |
| 10 | **token-expired** (backend) | 401 after a failed refresh | "Signed out of your account. Local features still work." | Sign in |
| 11 | **backend-down** | backend 5xx / timeout / network to API | "Account service unavailable. Local features still work." | Retry |
| 12 | **loading** | request in flight | skeleton rows / spinner, no banner | - |
| 13 | **empty** | no data to show (no selection, no rules, no entries) | per screen | per screen |

Backend states (10, 11) never block market/analytics screens (ADR-003).

### 4.2 Per-screen matrix

Legend: **B** = global banner (4.1) shown, screen usable · **X** = screen
replaced by the state's own panel · **D** = screen shows data with a dimmed
"as of" label · **I** = inline message in place · **-** = not applicable.

| Screen | loading | empty | error | token-expired | kite-expired | vault-locked | disconnected | stale | market-closed | pre-open | holiday | backend-down | offline |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Welcome | - | - | I | - | - | - | - | - | - | - | - | I (account buttons hint) | I (account disabled) |
| Register | spinner on submit | - | I field/problem | - | - | - | - | - | - | - | - | I "try later" | I disabled |
| Verify notice | spinner | - | I | - | - | - | - | - | - | - | - | I | I |
| Login / MFA | spinner | - | I | I (session ended note) | - | - | - | - | - | - | - | I | I disabled |
| Forgot/Reset | spinner | - | I | - | - | - | - | - | - | - | - | I | I disabled |
| Account | skeleton | I (no events) | I per section | X → Login | - | - | - | - | - | - | - | X "unavailable" + retry | X offline |
| Kite wizard | spinner on connect | - | I step error | - | I (reconnect path) | X → Unlock (step 5) | normal | - | - | - | - | - | I connect disabled |
| Vault unlock | "unlocking…" (PBKDF2) | - | I wrong passphrase / wait | - | - | normal | - | - | - | - | - | - | normal (local) |
| Dashboard - Chain | skeleton rows | I "pick underlying" / "no strikes" | B | B (chip) | B, D | X → Unlock | X → Connect | B, per-cell age | B, D | B, D | B, D | B (chip) | B, D |
| Dashboard - Charts | skeleton | I "not enough snapshots yet" | I | B | B, D | X | X | B | D | D | D | - | D |
| Dashboard - AI | streaming indicator | I "AI not enabled" | I (AI error map) | - | I (context stale note) | X (key locked) | I (no data) | I note in context | I (as-of close) | I | I | - | I disabled |
| Dashboard - Alerts | skeleton | I "no rules" | I | sync chip | I "paused" | I "paused" | I "paused" | I "paused" | I "paused" | I "paused" | I "paused" | sync chip | I "paused" |
| Dashboard - Journal | skeleton | I "no entries" | I | - | normal | normal | normal | - | normal | normal | normal | - | normal |
| Settings | skeleton | - | I per section | I account section | I Kite section | I Kite/AI sections | I Kite section | - | - | - | - | I account section | I account + test disabled |
| About/Disclaimer | - | - | - | - | - | - | - | - | - | - | - | - | normal (bundled) |
| Onboarding tour | - | - | - | - | - | - | - | - | - | - | - | - | normal |
| Popup | spinner | - | status text | chip | status | status | status | status | status | status | status | chip | status |
| Order hand-off | - | I "no orders" | I | - | normal (no login needed) | normal | normal | I "price may be old" | I "market closed" | normal | I "holiday" | - | I disabled |

## 5. Chain table specification (UI-03, F5)

### 5.1 Columns

Calls on the left, puts on the right, strike in the middle, **mirrored** so the
columns nearest the strike are the most price-related (NSE convention; the
owner's list order is applied per side, outer-to-inner = OI first). Side
order configurable `[TA]`.

| Calls (outer → inner) | | Puts (inner → outer) |
|---|---|---|
| OI (with OI bar) · OI chg · Build-up tag · Volume · LTP · Chg % | **STRIKE** | Chg % · LTP · Volume · Build-up tag · OI chg · OI (with OI bar) |

- Optional columns (Settings): IV, Delta, Gamma, Theta, Vega (ADV-01), bid/ask
  (later). Hidden columns are not rendered (not just hidden by CSS).
- **Build-up tag**: short code + full text in tooltip and `aria-label`:
  `LB` Long build-up, `SB` Short build-up, `SC` Short covering, `LU` Long
  unwinding, `N` Neutral, `–` unavailable (ANALYTICS_DESIGN 4).
- Numbers: Indian grouping (`1,23,456` `[TA]`) or compact (`1.2L`, `3.4Cr`)
  per density setting; OI chg and Chg % always with sign (`+`/`−`) and arrow.
- "n/a" for null (never 0).

### 5.2 Highlighting

| Feature | Rule |
|---|---|
| ATM row | ATM per ANALYTICS_DESIGN 7: background token `--row-atm`, ◆ marker after the strike, `aria-current="true"` |
| Spot line | A divider row "spot 24,512" between the two strikes around spot |
| ITM shading | Calls ITM when strike < spot (call cells use `--cell-itm`); puts ITM when strike > spot. Shading applies to that side's cells only; label "ITM" in the cell's `aria-label` |
| OI bars | Inline bar width = cell OI / max OI on that side **in the visible window**; CE bars grow toward the strike from the left, PE from the right; numeric value always printed; bar is `aria-hidden` |
| Support / resistance | Small "S1..S3" / "R1..R3" badge next to the strike (ANALYTICS_DESIGN 5) |
| Per-cell freshness | If `now - lastTickAt[token] > stale.instrumentSeconds` (KITE 6.7) the row's LTP/Chg cells show a clock icon + "updated 3m ago" tooltip; text dims one step (still ≥ 4.5:1 contrast) |
| Flash on change | LTP/OI cells: 600 ms background fade `--flash-up` / `--flash-down` + the sign already shown. Off when Settings "Flash cells" is off **or** `prefers-reduced-motion: reduce` |

### 5.3 Layout

- Sticky header (column titles) and sticky strike column on horizontal scroll.
- Narrow panel (< 400 px): default columns OI, OI chg, LTP per side; others
  via Settings or horizontal scroll `[TA]`.
- **Virtualisation threshold:** rows > 60 (config `ui.chain.virtualizeAbove`
  `[TA]`) -> only visible rows + overscan 10 are mounted (library chosen under
  W8 in the UI step, e.g. TanStack Virtual). The default window ±10 = 21 rows
  is not virtualised.

### 5.4 Update strategy (F5)

```
offscreen tick worker ──(batched every 250 ms, KITE 6.4)──► side panel port "chain:<id>"
                                                               │
                                 zustand store: Map<instrumentToken, TickState>   (ADR-012)
                                                               │
     <Row strike=…> (memo, renders once per window change)
        <Cell token=t field="ltp">  → useTick(t, s => s.ltp)   // selector subscription
```

- Each **cell** subscribes to one field of one token with a selector +
  shallow equality, so a tick re-renders only cells whose value changed.
- Rows and the table re-render only when the **window** changes (MKT-06
  re-centre, expiry change), never per tick.
- Derived per-row values (OI chg, tag) arrive pre-computed from the analytics
  worker in the same batch.
- **Render-count test (F5 acceptance):** React Profiler test feeds 100 batches
  of ticks touching 5 tokens; asserts table and row render counts stay at 1
  and only the touched cells re-render.

## 6. Theme tokens (UI-10)

CSS custom properties on `:root`, switched by `data-theme="light|dark"`;
"System" follows `prefers-color-scheme`. Contrast checked by script
(WCAG 2.x formula): every text token vs every background token >= **5.12:1**
(AA requires 4.5:1) - see report.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | #FFFFFF | #121417 | Page |
| `--surface` | #F6F7F9 | #1B1F24 | Cards, header |
| `--row-atm` | #FFF4CC | #3A3416 | ATM row |
| `--cell-itm` | #EEF2F7 | #1E252D | ITM cells |
| `--text` | #1A1D21 | #E6E8EB | Body text |
| `--text-muted` | #555E69 | #A3ABB5 | Secondary, stale |
| `--up` | #0B5FA0 (blue) | #6CB4F0 | Positive change |
| `--down` | #A84300 (vermillion) | #FF9F5A | Negative change |
| `--warn` | #7A4F00 | #F0C060 | Stale/delayed |
| `--error` | #B3261E | #F2B8B5 | Errors |
| `--accent` / `--focus` | #1A5FD6 | #8AB4FF | Links, focus ring (2 px, offset 2 px) |
| `--flash-up` / `--flash-down` | `--up` at 15 % | `--up` at 25 % | Change flash |
| `--status-live` / `--status-delayed` / `--status-closed` | `--up` / `--warn` / `--text-muted` | same | Status dot (always with text) |

**Colour-blind-safe up/down:** blue vs vermillion (the blue/orange pair from
the Okabe-Ito palette, distinguishable in the common red-green deficiencies),
**never red/green**. Colour is never the only signal: every change shows a
sign (`+`/`−`) and an arrow (`▲`/`▼`); status dots always have a text label;
CE/PE are told apart by position and header text, not colour.

## 7. Accessibility (UI-09) - target WCAG 2.2 AA `[TA]`

| Area | Design |
|---|---|
| Keyboard | All actions reachable by Tab; visible focus ring; no keyboard traps; dialogs trap focus and return it on close |
| Chain table | `role="grid"` with roving tabindex: arrow keys move between cells, Home/End row ends, PageUp/PageDown by 10 rows, `Enter` opens the row menu (Explain, Buy/Sell in Kite) `[TA]` |
| Shortcuts (EXT-07, configurable, shown in Help) | `/` focus underlying search; `Alt+1..5` tabs; `A` jump to ATM row; `R` reconnect; `L` lock vault |
| Tabs | WAI-ARIA tabs pattern (`role="tablist"`, `tab`, `tabpanel`, arrow keys) |
| Live regions | Status bar is `aria-live="polite"` for state changes only (connected/expired/stale), **not** for ticks; AI answer region `aria-live="polite"` with `aria-busy` while streaming |
| Cells | Each cell `aria-label` e.g. "24500 call, last price 98 rupees, down 6.3 percent, short build-up, in the money" |
| Charts | Each chart has a "View as table" toggle and a text summary (UI-05/09) |
| Motion | `prefers-reduced-motion` disables flashes and animated bars |
| Text size | Layout works at 200 % zoom; density setting |
| Language | `lang="en-IN"`; numbers formatted with `Intl.NumberFormat('en-IN')` |
| Testing | axe-core automated checks in component tests + manual keyboard walkthrough per release (UI-09 acceptance) |

## 8. Open points

| ID | Item |
|---|---|
| O-1 | Owner's column list "(OI … chg% \| STRIKE \| mirrored call side)" read as calls-left/puts-right (NSE convention) - confirm side order |
| O-2 | Popup vs action-click-opens-panel: design uses the popup with an **Open app** button; alternative is no popup and the icon opens the panel directly |
| O-3 | Content-script helpers stay out (ADR-008) |
| U-6 | Google sign-in / TOTP in first release (affects Login and Account screens) |
| U-10 | Disclaimer and stance wording |
