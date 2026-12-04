# extension/ - Chrome MV3 extension

React 18 + Vite 8 + CRXJS (ADR-011), TypeScript strict. Permissions and CSP:
[docs/PERMISSIONS_JUSTIFICATION.md](../docs/PERMISSIONS_JUSTIFICATION.md).

## Commands (run from `extension/`, after `pnpm install` at the repo root)

| Command | What it does |
|---|---|
| `pnpm dev` | Dev server with hot reload. Load `extension/dist-dev` as an unpacked extension once; edits to pages and the service worker reload automatically. Keep the dev server running. |
| `pnpm build` | Production build into `extension/dist`. |
| `pnpm scan` | Bundle scan of `dist` - fails on mock markers, `localhost`, `eval`, `chrome.storage.sync`, order endpoints, source maps. |
| `pnpm test:e2e` | Playwright: loads `dist` into Chromium and checks the ping round trip and zero console errors in every context. Run `pnpm build` first. |
| `pnpm typecheck` | Type-checks config, app, core (without DOM types), worker, unit-test and e2e code (six tsconfigs). |
| `pnpm test` (repo root) | Vitest unit tests for `packages/*` and `extension/test` (Node; fake chrome.* and fake IndexedDB). |

Build flags: `OCL_KITE_CONTENT_SCRIPT=1` adds the (empty) kite.zerodha.com content
script and its host permission (off by default, ADR-008). `OCL_OMIT_KEY=1` drops the
manifest `key` (only for a Chrome Web Store upload).

## Load unpacked

1. `pnpm build` (or `pnpm dev` and use `dist-dev`).
2. Open `chrome://extensions`, switch on **Developer mode**.
3. **Load unpacked** -> choose `extension/dist`.
4. The ID shown must be `meifdjhfogjajeieamkoadpeigcaglpp`.
5. Click the toolbar icon -> **Open app** -> the side panel shows "Round-trip: ok".

## The extension's parts, in plain language

An extension is not one program. Chrome runs several separate parts of it, each in
its own sandbox, and they can only talk by sending messages - like separate
services that call each other over a message queue, not by sharing variables.

| Part | File | Plain explanation | Spring analogy | Lives how long | What it will do |
|---|---|---|---|---|---|
| **Service worker** (background) | `src/background/service-worker.ts` | The extension's switchboard. No window. Chrome starts it when a message or event arrives and stops it after ~30 s of quiet, losing anything kept in memory. | A stateless `@Service` that the container may destroy and re-create at any time - state must live in storage, not in fields. | Seconds to minutes | Routes messages, holds the Kite and backend clients, decrypts secrets on demand, wakes on alarms. |
| **Side panel** | `src/sidepanel/` (React) | The main app window docked next to the web page. | The web UI (Thymeleaf/SPA) of the app. | While the panel is open | Dashboard, chain table, AI, account screens. |
| **Popup** | `src/popup/` (React) | The small window under the toolbar icon. | A status endpoint with a "go to app" link. | While it is open (closes on blur) | Connection/market status, "Open app". |
| **Options page** | `src/options/` (React) | A full browser tab for settings. | An admin/settings page. | While the tab is open | Settings (FRONTEND_DESIGN 3.10). |
| **Offscreen document** | `src/offscreen/` | An invisible page the service worker creates. It lives much longer than the service worker and can start Web Workers. Only one may exist. | A long-running background `@Component` (e.g. a message listener) that holds connections. | Until closed | Holds the Kite WebSocket and starts the analytics workers (ADR-005). |
| **Web Worker** | `src/workers/ping.worker.ts` | A background thread started by the offscreen page. Heavy number-crunching runs here so pages never freeze. No `chrome.*` APIs. | A thread-pool worker (`@Async` executor) doing CPU work. | As long as the offscreen page | Decode binary ticks, compute analytics. |
| **Content script** | `src/content/kite.ts` (empty, off) | Code that Chrome would inject into kite.zerodha.com pages. | A filter injected into someone else's app - risky, so it is switched off. | - | Nothing in the first release (ADR-008). |

The Step 2.2 "ping" shows the message path working end to end:
side panel -> service worker -> (creates) offscreen document -> Web Worker -> back,
every message checked with a zod schema and a sender check, each hop time-stamped
and shown in the side panel.

## Core libraries (Step 2.3) - `src/core/` and `packages/shared/`

Non-UI building blocks. None of them imports React or uses the DOM (checked by ESLint,
by a unit test, and by type-checking `src/core` without DOM types).

| Module | Where | Plain explanation | Spring analogy |
|---|---|---|---|
| AppError | `packages/shared/src/errors` | One error type everywhere: `code`, `userMessage` (safe to show), `safeDetails` (safe to log/send), `cause` (stays local). | A custom `RuntimeException` with an error-code enum, mapped by `@ControllerAdvice`. |
| Logger | `packages/shared/src/logger` | Levels debug/info/warn/error; every message and data object is redacted first (password, passphrase, token, secret, api key, authorization, ... at any depth, any case; plus Bearer/JWT/`?key=` patterns in text). | SLF4J with a masking Logback converter. |
| Message bus | `packages/shared/src/bus` (contracts), `src/core/bus` (transport) | Each message type declares its zod payload/response schema, who may send it, who answers, a timeout and whether it is sensitive. The receiver works out the real sender from Chrome's data (extension id + page URL), never from the message. Errors come back as AppError. | `@RequestMapping` + `@Valid` DTOs + `@PreAuthorize` + a client with a read timeout. |
| chrome.storage wrapper | `src/core/storage` | Every key declared once with area (`local` or `session` - `sync` does not exist) and zod schema; invalid values are refused on write and reported on read. | A typed repository that validates on save and load. |
| IndexedDB | `src/core/idb` | Database `optionchain` v1 with six stores; versioned migrations run in order in one transaction; a failing migration leaves the old version and data untouched; never opens a newer database. | Flyway for the browser database. |
| Vault | `src/core/vault` | Kite and Gemini keys encrypted with AES-GCM-256; key from the passphrase via PBKDF2-SHA-256 (600,000 iterations minimum). Unlock keeps the key only in `storage.session` (memory). Auto-lock after idle/absolute limits; wrong-passphrase back-off; change passphrase; wipe. | Jasypt-style encryption with the key derived from the user's password. |
