# Security review - Kite integration (Phase 4)

Step 4.6 (owner's pack). Date: 2026-11-29. Scope: Steps 4.1-4.5 in `extension/src/core/kite/`,
`extension/src/core/vault/`, the bus (`core/bus/`, `packages/shared/src/bus`, `messages/kite.ts`),
the logger redaction, `background/service-worker.ts`, `config/kiteConfig.ts`, the manifest and the
side-panel Kite/vault screens. No features were added; findings were fixed where Critical/High (none)
and where a Medium/Low fix was small and on the secret path.

Method: (1) an independent review by a separate agent that got the code and the project rules, not
this author's conclusions; (2) own checks - secret-path inventory, bus permission table, redaction
rules, bundle scan + extra greps of the production build, error-path inventory; (3) every fixed
finding first got a failing regression test (`extension/test/kite/reviewFixes.test.ts`), then the
fix. All suites, the production build scan and the real-Chrome e2e were re-run afterwards.

## 1. Result

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | - | 0 |
| High | 0 | - | 0 |
| Medium | 2 | 2 | 0 |
| Low | 8 | 6 | 2 (K-9, K-10) |
| Info | 4 | 1 (scan rules) | 3 (accepted / documented) |

No Critical or High finding: Phase 4 can proceed once the owner approves.

## 2. Findings

| ID | Sev | Area | Finding | Disposition |
|---|---|---|---|---|
| K-1 | Medium | Secret path / state | `login.complete` stored the access token before `loginSucceeded` committed the state. A failure after the transition (alarm or storage error) or a login that finished after the attempt had timed out/been cancelled could leave the token in `storage.session` while the state said DISCONNECTED; no reconcile rule removed it, and the REST session provider read the token regardless of state, so REST calls could run while the UI said "not connected". | **Fixed.** `loginSucceeded` removes (and invalidates, K-3) the token on ANY commit failure, the handler then moves CONNECTING -> DISCONNECTED; reconcile removes a token found in any non-session state (except during CONNECTING); new `activeSession()` hands credentials to REST calls only in CONNECTED/ERROR and the service worker uses it. Tests: K-1 x3. |
| K-2 | Medium | Limiter | The token bucket refilled with `now - last` from the wall clock without clamping; a backwards clock change (NTP / manual, -1 h) made the token count about -3600 on the 1/s quote bucket, blocking quotes for an hour and then rejecting with KITE_CLIENT_BUSY. | **Fixed.** Elapsed time clamped at 0. Test K-2 (failed before: the next token came after ~1 h). |
| K-3 | Low | Secret lifetime | Tokens obtained but discarded (profile user-id mismatch; commit refused because the attempt ended) were dropped locally but stayed valid at Kite until 06:00. | **Fixed.** One best-effort `DELETE /session/token` on those paths (and for orphan tokens found by reconcile). Covered by test K-1 (one DELETE seen). |
| K-4 | Low | Redirect / state | The one-time login `state` was read and deleted in two awaits outside any lock; two concurrent completes could both pass the state check. Not a bypass (Kite's request_token is single use) but a double exchange. | **Fixed.** `prepare`/`complete` run serialised in the login service. Test K-4: two concurrent completes -> exactly one POST reaches Kite. |
| K-5 | Low | Error attribution | A late 403 from a request that used an OLD token (e.g. a 60 s instruments call) could expire a NEW session started meanwhile. | **Open (Phase 5).** Only reachable once long-running market-data callers exist; fix by tagging each request with the session's `loginAt` and ignoring errors from another session. Tracked for Step 5.x. |
| K-6 | Low | CSV parser | An unterminated quote swallowed the rest of the dump into one field and still "succeeded" with 1 bad row (silent truncation); `z.coerce.number('')` turned empty numeric fields into 0 (lot size 0 = later division hazard) and accepted `0x10`. | **Fixed.** Unterminated quote -> `KITE_RESPONSE_INVALID` (whole dump rejected, caller keeps yesterday's list); strict decimal/integer patterns, empty or non-decimal = bad row. Tests K-6 x2. |
| K-7 | Low | Error map | `TokenException` with a status other than 403 mapped to KITE_UNKNOWN_ERROR -> state ERROR and retries with a token Kite rejects. | **Fixed.** TokenException with any status (outside the login exchange) -> KITE_SESSION_EXPIRED -> EXPIRED. Two older expectations updated. Test K-7. |
| K-8 | Low | Token transport | `fetch` followed redirects by default; requests carry `Authorization: token key:access` (DELETE also has the token in the query). | **Fixed.** `redirect: 'error'` on every Kite request (Kite REST does not redirect). |
| K-9 | Low | Resources | No byte cap on response bodies / gunzip output / synchronous CSV parse. Source is only api.kite.trade. | **Open (Phase 5, MKT-01).** Cap Content-Length and decompressed size, parse in a Web Worker - belongs to the instruments loader. |
| K-10 | Low | Defence in depth | `storage.session` (vault key, Kite token) is readable by every extension page; the side panel's `storage.onChanged` listeners receive the changed values (not rendered). "The worker owns secrets" is a code convention, not a Chrome boundary. | **Accepted + documented.** Mitigated by the strict CSP (no inline/remote script), no content scripts (ADR-008), React escaping. Option for later: `chrome.storage.session.setAccessLevel` is already the trusted default; narrowing listeners to `chrome.storage.session.onChanged` + key check is cosmetic. |
| K-11 | Info | Bundle scan | The scan forbade `/orders` but not the rest of KITE 5.1's never-called list nor `enctoken`. | **Fixed.** Rules added: `/gtt`, `/portfolio`, `/margins`, `enctoken` (16 rules). Negative control: planted strings -> exit 1; clean build -> exit 0. |
| K-12 | Info | Token transport | `DELETE /session/token` puts the token in the query (Kite's documented format, same in the official clients). | Accepted. Only the route is ever logged (tested). |
| K-13 | Info | Limiter | Time spent queued in a bucket does not count towards the request timeout (max wait = queue cap / rate, e.g. 20 s for quotes). | Accepted by design; callers can abort; `KITE_CLIENT_BUSY` caps the queue. |
| K-14 | Info | Storage | Optional Kite content script (flag, off; ADR-008) could read the storage.local ciphertext if ever enabled. | Accepted; the flag stays off; re-review if ADR-008 changes. |

## 3. Checked and correct (evidence)

- **Secret paths** (every read/write of api_key, api_secret, access_token, request_token, checksum,
  passphrase, vault key): api_key/api_secret only as AES-GCM ciphertext in `storage.local`
  (`vault.kite`), decrypted in the worker for the checksum only; the secret never leaves the worker
  (only SHA-256 of key+request_token+secret is sent). access_token only in `storage.session`
  (`kite.session`, allow-listed fields; `enctoken`, `public_token`, `email` dropped). request_token
  only in memory for one exchange. Passphrases travel once in `sensitive` bus messages and are never
  logged. Pages receive the masked user id only. Logs: redaction by key (`token`, `secret`,
  `apikey`, `passphrase`, `checksum`, `keyb64`, ...) and by value pattern (`token key:access`), and
  the HTTP core logs only the route. Proven by the Step 4.5 scans (unit whole-session scan of
  storage.local + IndexedDB + session + logs; real-Chrome scan) and the Step 4.3/4.4 no-leak tests.
- **Redirect validation** (`kiteLogin.ts`): 32-byte random state, single use (deleted before any
  check), constant-time compare, 600 s TTL, exact origin + path of `chrome.identity.getRedirectURL()`,
  `status=success` required, `request_token` `^[A-Za-z0-9]{6,128}$`, sent only in a form body;
  nothing from the redirect is reflected or stored; rejection reasons are fixed strings. Now also
  serialised (K-4).
- **Bus:** receiver checks own extension id, own `chrome-extension://` origin and the exact page
  path; no `externally_connectable`, no `onMessageExternal`, no content scripts. Secret-carrying
  messages (`kite.saveCredentials`, `vault.unlock`, `kite.login.*`) are side-panel only;
  `vault.changePassphrase` side panel/options; handler errors always cross as AppError (`cause`
  dropped, details redacted twice; unknown errors -> INTERNAL without their text).
- **Mock leakage into the production bundle:** `pnpm --filter @ocl/extension build && ... scan` ->
  `bundle scan: OK (18 files, 16 rules)`; extra greps of `dist/` for `OCL_TEST_ONLY`, `mockaccesstoken`,
  `mockKite`, `startMock`, `127.0.0.1`, `localhost`, `fake-indexeddb`, `FakeStorage`, `/orders`,
  `/gtt`, `/portfolio`, `/margins`, `enctoken`, test api key, `console.log`: no hits.
- **Error handling:** every Kite/vault path throws AppError (the only plain `Error` is an unreachable
  config guard in `sessionExpiry.ts`, config is regex-validated at load); POST/DELETE never retried;
  ABORTED and CLIENT_BUSY never retried; schema drift / malformed JSON -> KITE_RESPONSE_INVALID, no
  crash; a failed wizard save wipes the half-created vault.
- **Limiter:** FIFO, each retry takes a new token (no bypass, no double spend), aborted waiters leave
  the queue, timers and listeners are released in `finally`; queue cap -> CLIENT_BUSY; separate
  buckets per config; now clock-safe (K-2).

## 4. Open items for the owner

- Approve Phase 5 (this review is the gate).
- K-5 and K-9 are scheduled into Phase 5 (they need the market-data callers that Phase 5 builds).
- Still open from earlier: BUG-1/BUG-2 (backend CI red), kite.trade exceptions page paste (rate-limit
  re-check), the manual real-key Kite test (docs/MANUAL_KITE_TEST.md).
