# Permissions Justification (CLAUDE.md F6, LEG-05)

Every entry in the extension manifest with the reason it exists. **Rule:** a
permission is added to `extension/manifest.config.ts` only together with a row
here. Last updated: Step 2.2 (2026-11-29). Source of truth for the built file:
`extension/dist/manifest.json` (checked by the e2e test
`extension loads with the stable dev id and the expected manifest`).

Last updated: Step 8.1 (2026-12-04).

## 1. API permissions

| Permission | Why | First used in | Risk / scope |
|---|---|---|---|
| `sidePanel` | The main app lives in Chrome's side panel (FRONTEND_DESIGN 1); the popup's "Open app" button calls `chrome.sidePanel.open()`. | Step 2.2 (popup) | No access to web pages. |
| `offscreen` | One invisible offscreen document hosts the Web Workers (tick decoding, analytics) and later the Kite WebSocket; reason `WORKERS` (ADR-005). | Step 2.2 (ping round trip) | No user-visible UI; no host access. |
| `storage` | `chrome.storage.local` (encrypted vault blobs, preferences, refresh token) and `chrome.storage.session` (unlocked key material, access tokens) - DATA_DESIGN 4. `storage.sync` is never used (lint + bundle scan). | Vault / storage steps | Data stays in the browser profile (A1). |
| `identity` | `chrome.identity.launchWebAuthFlow` for the Kite login (KITE_INTEGRATION_DESIGN 3) and `getRedirectURL()` for the redirect URL shown in the wizard. | Kite login step | Opens Kite's own login window; no Google account access is requested. |
| `alarms` | Wakes the short-lived service worker at fixed times even if no page is open: 06:00 IST Kite session expiry, the daily instruments load (~08:30), vault auto-lock and retention clean-up (KITE_INTEGRATION_DESIGN 4.2, DATA_DESIGN 3.7). Owner listed it in Step 2.2; replaces the offscreen `setTimeout` approach noted in earlier designs, which only works while the offscreen document is alive. | Expiry / instruments steps | Timers only. |

Not requested (and why): `tabs` (not needed - `sidePanel.open` takes a window
id), `scripting`, `webRequest`, `cookies` (A2: never read Kite web-session data),
`notifications` (added with alerts, ADV-03, with its own row), `unlimitedStorage`
(only if the quota measurement in DATA_DESIGN 3.6 shows it is needed),
`declarativeNetRequest` (only if the D13 fallback F2 is needed).

## 2. Host permissions

| Host pattern | Why | Notes |
|---|---|---|
| `https://api.kite.trade/*` | Official Kite Connect REST API: session token exchange, profile, instruments, quotes, historical (KITE_INTEGRATION_DESIGN 5.1; EXTERNAL_FACTS A, verified). | Lets the service worker / offscreen document call the API. Whether Kite also sends CORS headers is open (O-6); the host permission is the safe default. |
| `<OCL_API_BASE_URL>/*` (our backend; local builds `http://localhost:8080/*`, production placeholder `https://api.optionchain.invalid/*` until a host exists) | Step 3.8: the service worker calls our own account API (login, refresh, sessions, export, delete - AUTH_DESIGN 7). Build-time value; https only, plain http only for localhost (`manifest.config.ts` refuses anything else). | Only account data travels here - never Kite/Gemini keys, tokens or market data (A1). The backend's CORS also allows exactly the extension origin. |
| `https://kite.zerodha.com/*` | **Only when built with `OCL_KITE_CONTENT_SCRIPT=1`.** Needed by the (empty) content script. | **Off by default** - ADR-008 (owner) says no Kite-page content script in the first release. The Kite login page and offsite basket do not need a host permission (they are opened as normal windows). |
| Optional `https://generativelanguage.googleapis.com/*` | The user-initiated AI Settings "Test key" request validates the user's model access directly with Google. AI settings do not send keys to our backend. | Requested only after the user opts in and presses Test key; can be revoked in Chrome extension site access settings. |

The Kite WebSocket (`wss://ws.kite.trade`) needs no host permission; it is
allowed in the CSP `connect-src` instead. Gemini's origin is also allowed by
`connect-src`; its host permission remains optional and is requested only for a
user-initiated key test.

## 3. Content scripts

| Script | Matches | Default | Why |
|---|---|---|---|
| `src/content/kite.ts` (empty) | `https://kite.zerodha.com/*` | **Not in the manifest** | Wired and buildable as the owner asked (Step 2.2); included only with `OCL_KITE_CONTENT_SCRIPT=1`. Enabling it by default needs the owner to revisit ADR-008. If ever enabled it must never read cookies, storage, `enctoken` or page network data (A2). |

## 4. Content Security Policy (`content_security_policy.extension_pages`)

Production value (checked by the e2e test - no `localhost`, `unsafe-inline` or `unsafe-eval`):

```
default-src 'self'; script-src 'self'; object-src 'none'; worker-src 'self'; style-src 'self';
img-src 'self' data:; font-src 'self'; connect-src 'self' https://api.kite.trade
https://generativelanguage.googleapis.com wss://ws.kite.trade <OCL_API_BASE_URL origin>;
base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

`<OCL_API_BASE_URL origin>` is replaced at build time with the configured backend origin (for
example, the production placeholder `https://api.optionchain.invalid`). The Gemini API origin is
allowed by `connect-src`; its host permission remains optional and is requested only for the
user-initiated Settings key test.

| Directive | Why |
|---|---|
| `script-src 'self'` | Only bundled code runs; no remote code (MV3, F6). |
| `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'` | Remove plugin, base-tag and framing attack surfaces. |
| `worker-src 'self'` | Web Workers only from the extension package. |
| `style-src 'self'` | Bundled CSS only (React's style property updates are not blocked). |
| `connect-src` | The extension itself, the official Kite REST and WebSocket origins, and (Step 3.8) the backend API origin from `OCL_API_BASE_URL`. The AI step adds Google's API origin. |
| `form-action 'none'` | No forms submit anywhere (the order hand-off form was dropped, ADR-022). |

Development builds (`pnpm dev`) add `http://localhost:5173` to `script-src`,
`ws://` + `http://localhost:5173` to `connect-src` and `'unsafe-inline'` to
`style-src` for hot reload. These never reach production: the bundle scan fails
on `localhost`, and the e2e test asserts the production CSP.

## 5. Extension ID (manifest `key`)

- Chrome derives an extension's ID from its public key. Without a `key`, every
  unpacked install gets a random ID, which would change the Kite redirect URL
  (`https://<id>.chromiumapp.org/`) and break login.
- `extension/config/dev-extension-key.pub.b64` holds a **public** key (RSA-2048,
  base64 DER) written into the manifest as `key`. Resulting ID:
  **`meifdjhfogjajeieamkoadpeigcaglpp`** (asserted by the e2e test).
- How it was made: `openssl genrsa 2048 > key.pem`;
  `openssl rsa -in key.pem -pubout -outform DER | base64 -w0` -> manifest `key`;
  ID = first 32 hex chars of SHA-256(DER), each hex digit `0-f` mapped to `a-p`.
  The private key is **not** needed to load an unpacked extension and is not
  committed (`*.pem` is git-ignored).
- **Production ID:** the product is for personal use (ADR-021), so the
  production build keeps the same `key` -> same ID -> the same Kite redirect URL
  works for dev and the owner's daily build. If the extension were ever uploaded
  to the Chrome Web Store, the store assigns the ID: build with
  `OCL_OMIT_KEY=1`, and register that new ID's redirect URL in the Kite console.
