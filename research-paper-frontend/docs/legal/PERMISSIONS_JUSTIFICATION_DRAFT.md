# Chrome Permissions Justification Draft

> **DRAFT - requires review by a qualified professional**
>
> Store submission se pehle current manifest against validate karein.

## `sidePanel`

Used to show the main dashboard, chain, analytics and account screens beside
the browser.

## `offscreen`

Used to keep the Kite WebSocket and analytics workers alive without UI.

## `storage`

Used for browser-local preferences, vault ciphertext, account session credentials
and local usage state. `storage.sync` is not used.

## `identity`

Used only for Kite login through `chrome.identity.launchWebAuthFlow` and the
browser-generated redirect URL. This permission does not request Google account
login.

## `alarms`

Used for vault/session expiry, instrument refresh and local timers. It does not
transmit content.

## Host permissions

### `https://api.kite.trade/*`

Used for the user's own Kite REST API key/session, profile, instruments and
quotes. The app never submits Kite credentials to its backend.

### `OCL_API_BASE_URL/*`

Used for account, authentication and allow-listed preference synchronization
only. The exact origin is injected at build time and HTTPS is enforced for
non-local production origins.

### Optional `https://generativelanguage.googleapis.com/*`

Requested only after the user enables AI and initiates a Google key test or
enabled explanation. User prompt/context goes directly to Google through the
browser.

## Content Security Policy

The production CSP allows only bundled scripts/styles/workers and approved
network origins. Remote code, source maps and `eval` are disallowed.

## Not requested

- `tabs`
- `cookies`
- `webRequest`
- `browsingData`
- `scripting`
- `declarativeNetRequest`
- `notifications` unless implemented and separately justified
- `unlimitedStorage` unless storage use requires it

## Content script

No Kite content script is enabled by default. It is included only by an explicit
build flag and may not read cookies, passwords or page network credentials.
