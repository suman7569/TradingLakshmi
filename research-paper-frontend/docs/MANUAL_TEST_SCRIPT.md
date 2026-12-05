# Manual Integration Test (owner-run, real credentials)

**Step 10.3 — 2026-12-05.** This is a manual procedure for the owner to run locally. The
assistant has not run the app, entered credentials, or made requests using real credentials.

This test uses your own Kite Connect credentials and, only if you choose, your own Gemini key.
Run it in a dedicated Chrome profile. Never paste credentials, tokens, private account details,
or unredacted DevTools output into chat, issues, screenshots, HAR files, or this report.

## 1. Safety and prerequisites

- Use a Kite Connect app and Chrome version supported by the extension. Keep your Zerodha password
  and 2FA exclusively on Zerodha's own login page.
- Have the project installed and build it locally using the instructions in
  [LOCAL_SETUP.md](./LOCAL_SETUP.md) and [extension/README.md](../extension/README.md).
  Load the intended unpacked extension from `extension/dist` (or `dist-dev` if intentionally
  testing the development build); confirm the extension ID shown by `chrome://extensions`.
- For account/backend checks, use only a backend deployment you control and a test account. The
  extension build's `OCL_API_BASE_URL` determines its backend destination. Do not use this
  procedure against an unfamiliar or production backend.
- Keep order placement out of scope. Do not press **Buy**, **Sell**, **Open in Kite**, or submit,
  modify, or cancel an order. This product is educational; it does not place orders itself.
- Do not use the free-tier Gemini path unless you accept the data-use warning shown in Settings.
  AI context is sent directly to Google when you explicitly make an AI request.
- Keep a private local note of observations. Share only the redacted report template in section 8.

Rule A1 means Kite keys, secrets, access/request tokens, Gemini keys, prompts, AI answers, and
market data must not cross to **our backend**. Kite calls go directly from the extension to Kite.
Gemini calls, if explicitly enabled, go directly from the extension to Google. See
[SYSTEM_DESIGN.md](./SYSTEM_DESIGN.md), [API_CONTRACTS.md](./API_CONTRACTS.md), and
[AI_DESIGN.md](./AI_DESIGN.md).

## 2. Open the extension and prepare DevTools

1. Open `chrome://extensions`. Confirm the intended extension is enabled and note its version and
   ID privately. Do not post the ID if your build uses a different one.
2. Click the extension's toolbar icon, then **Open app**. Keep the side panel open.
3. Before connecting Kite, open the side-panel DevTools: right-click inside the panel and choose
   **Inspect** (or use the panel's DevTools shortcut if available).
4. In DevTools **Network**, enable **Preserve log**, clear the existing log, and leave the panel's
   DevTools open. Do not save/export a HAR; request headers can contain credentials.
5. In `chrome://extensions`, find the extension and choose its **Service worker** inspect link to
   open worker DevTools. In its **Network** panel, enable **Preserve log** and clear the log before
   continuing. If you need to inspect WebSocket frames, use `chrome://inspect/#pages` to inspect the
   extension's offscreen page, if Chrome lists it. Do not copy frame contents or credential-bearing
   headers.
6. In each Network panel, use the filter box to isolate your configured backend hostname. Keep this
   view ready for the A1 spot-check in section 6. Do not assume the backend host is `localhost`;
   use the value configured in the build you loaded.

DevTools may not retain requests made before it opened. If that happens, clear the log and repeat
the relevant user action after DevTools is open.

## 3. Set up and connect Kite

1. In the side panel, under **Kite connection**, click **Set up Kite connection**.
2. Select **I have a Connect app**, then click **Next**.
3. Follow the **Create the app** step. Use **Copy** beside the displayed **Redirect URL**, then
   register that exact URL, including its trailing slash, in your Kite developer console. Return
   to the extension and click **Next**.
4. Enter the Kite **API key** and **API secret** in the extension's form and click **Next**.
   Do not put either value in a terminal command, browser URL, DevTools console, or report.
5. Enter and repeat a strong **Vault passphrase**. Check **I understand that this passphrase cannot
   be recovered**, then click **Next**.
6. On the confirmation step, verify the key is masked and the secret is hidden. Click
   **Save to vault**. Expected: the encrypted-vault confirmation, including **Nothing left this
   browser.** Click **Done**.
7. In **Kite connection**, click **Connect Kite**. If prompted, enter the vault passphrase into the
   extension's **Vault passphrase** field.
8. Complete sign-in and 2FA only in the Kite-hosted login window. Expected: it closes and the
   extension shows a connected state with a masked Kite user ID. Never report the full user ID.
9. Click **Check connection**. Expected: it remains connected if Kite accepts the session.
10. Click **Disconnect** and confirm the UI shows disconnected. Reconnect only if continuing
    section 4.

Expected network destinations for this section: Kite's own login host and official Kite API host,
not the configured backend. A `session/token` or `user/profile` request to Kite is not a backend
request. In Network, inspect only the host, method, and route for Kite requests; do not expand,
copy, or screenshot authorization headers or request/response bodies.

For the detailed login-only checklist, see [MANUAL_KITE_TEST.md](./MANUAL_KITE_TEST.md).

## 4. Load instruments and inspect the chain

1. Reconnect Kite as in section 3 if disconnected.
2. Under **Instrument list**, click **Download now** (or **Download again** if a list is already
   present). Expected: a progress state followed by a completed state and exchange rows. If the
   UI offers **Try again now** after a failure, record the displayed error first; retry only once
   after confirming the cause is transient.
3. Under **Option universe**, confirm in-scope underlyings and expiry dates are populated from the
   downloaded data.
4. In **Underlying**, click the **Search underlying** field, type `NIFTY`, use the arrow keys to
   highlight the intended index, and press **Enter**.
5. In **Expiry**, choose the nearest listed expiry. Confirm the label/date is from the displayed
   instrument data.
6. Confirm the chain appears in mirrored **Call (CE) | Strike | Put (PE)** columns. Check the spot,
   ATM row, timestamps, and stale indication. Do not interpret stale/saved data as live.
7. During an open market session, observe incoming values for up to one minute. **LIVE: ON** is
   acceptable only while the WebSocket is connected, the market is open, and data is fresh. If any
   condition is false, expect **LIVE: OFF**. Outside market hours, do not expect live ticks.
8. Disconnect Kite while the chain is visible. Expected: the chain must no longer imply that data
   is updating; the Kite status is disconnected and the data is marked stale or otherwise not live.
   Reconnect only if continuing.
9. Do not click any **Buy** or **Sell** action. If an order confirmation dialog appears because of
   an accidental click, close it with **Cancel/Close**. Never click **Open in Kite** for this test.

## 5. Analytics and optional Gemini check

1. With the selected chain visible, scroll to **Analytics**. Check that displayed metrics have
   `dataAsOf`/as-of information and that **Why** reveals the stance inputs. Open a
   **How is this calculated?** formula reference if present.
2. If you want to test Gemini, open **Settings** from the app navigation, then **AI**. Read the
   complete data-use warning and Google terms link before opting in. Do not enable AI if you do not
   accept sending the displayed context schema to Google.
3. If you opt in, enter your Gemini key only in the masked AI key field in Settings, keep the
   displayed model ID unless you intend to test a different supported model, and use **Test key**.
   Expected: a successful test indication; the key remains masked.
4. Return to the side panel, select the **AI** tab (or click an analytics **Explain** button), and
   send a harmless explanatory question, for example: “Explain what PCR measures in this snapshot.”
   Expected: an answer streams, has its disclaimer and data-as-of value, and the usage meter
   updates. Use **Stop** to test cancellation if a response is still in progress.
5. In Network, filter for the Google Generative Language host. A generation request, if made, must
   go directly to Google. Then recheck the backend host as described in section 6. Do not inspect,
   copy, or screenshot the Google API-key header, context body, prompt, or answer.
6. If AI is not enabled, skip these steps; do not enter a key. The panel should state that AI is
   off or that no key is saved.

## 6. A1 backend-boundary spot-check (required)

Perform this check after sections 3–5, with DevTools capture running:

1. In both the side-panel and service-worker Network panels, filter to the exact backend hostname
   configured in this build. Include any other origin you control that is acting as your backend.
2. Review every captured request to that backend by **host, path, method, and payload field names**.
   Depending on local setup, there may be no backend requests during Kite/market actions. Account
   or health checks may appear if you use those features.
3. Confirm no request, URL, query parameter, header, or payload sent to the backend contains Kite
   API keys/secrets, Kite access/request tokens, Gemini key, option quotes/OI/ticks, snapshots,
   AI context/prompt/answer, or other market data. Do not paste values into a report. A field name
   inspection is enough; avoid expanding credential-bearing headers.
4. Separately confirm that Kite API/WebSocket traffic is addressed to Kite's official hosts and
   any Gemini generation traffic is addressed to Google's official host, not your backend.
5. If any backend request appears to carry any of the A1 data above, stop testing immediately.
   Do not repeat the action, export a HAR, or share the request. Record only the backend route,
   method, names of the unexpected fields (not their values), and the action immediately before
   it. Treat this as a security failure.

Do not treat “no backend requests seen” as proof if DevTools opened late, the wrong backend host
was filtered, or the relevant action was not repeated while capture was active.

## 7. Settings, vault lock, and cleanup

1. Open **Settings** from the side-panel navigation. Change a harmless display preference, such as
   **Theme**, then return to the panel and verify it persists. Do not use **Clear local data**.
2. If comfortable, use the vault's **Lock now** action. Expected: the UI indicates the vault is
   locked; the Kite session is not presented as usable until the vault is unlocked. Unlock using
   the **Vault passphrase** field if continuing.
3. Click **Disconnect** when finished. Confirm the disconnected state. Lock the vault if it remains
   unlocked.
4. Close DevTools without saving/exporting Network data. Close the dedicated Chrome profile when
   done. Keep or remove the extension and its local vault according to your preference; removing
   it deletes local extension data. Revoke the Kite app/session separately in Zerodha if desired.

## 8. Report results safely

For any failure, record the exact visible error text, the step number, and what you clicked just
before it. Include the Chrome/extension version and whether the market was open. Do not retry
credential failures repeatedly. Never attach screenshots or logs unless carefully redacted; the
safest report contains no attachments.

Copy and fill in this template. Use `pass`, `fail`, `not run`, or `not applicable`; do not include
secrets, full tokens, passwords, full account identifiers, raw payloads, headers, or AI content.

```text
Manual integration test — date/time and timezone:
Chrome version:
Extension version/build (dist or dist-dev):
Extension ID confirmed in chrome://extensions: yes / no
Backend configured: local / other controlled host / none (host label only):
Kite app plan: Connect / other:

Kite wizard save confirmation shown: pass / fail / not run
Kite login and masked connected state: pass / fail / not run
Check connection: pass / fail / not run
Disconnect state: pass / fail / not run
Instrument download: pass / fail / not run
Underlying + expiry selection: pass / fail / not run
Chain + timestamps: pass / fail / not run
LIVE behavior appropriate to market-open, WS-connected, and fresh-data conditions:
  pass / fail / not run (describe conditions, no quote values)
Analytics as-of and stance inputs: pass / fail / not run
Gemini setup/test/stream: pass / fail / not run / not applicable
A1 spot-check performed with capture active: yes / no
Backend requests observed during Kite/market/AI actions: none / yes (host label, route, method)
A1 data observed on a backend request: no / yes (field names only; stop and escalate)
Vault lock/unlock: pass / fail / not run
Visible error text (redacted):
Step/action immediately before failure:
Service-worker or panel console errors (redacted; no tokens/headers):
Anything that incorrectly showed success or LIVE after a failure:
```

**A1 failure, unexpected order submission, or unmasked credential:** stop immediately, do not retry,
and report only that it occurred plus the step and non-sensitive field/route names. Never send the
credential or captured request to anyone.
