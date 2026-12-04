# Manual Kite Login Test (owner, real key)

Step 4.2 - 2026-11-29. For the owner only, with your own Kite Connect app. The automated tests use a
local mock of Kite and never call the real API (CLAUDE.md). This checklist is how you confirm the
real login once, by hand. Same file on both branches.

**Never paste your API secret, access token or request token into chat, an issue, a screenshot or a
log.** Where this guide asks you to report something, report only what is listed in step 6.

## 1. What you need

- A Zerodha account and a **Kite Connect** app (the paid Connect plan if you also want live data
  later; the login itself also works with a Personal app - NOT VERIFIED, please note which you used).
- Its **API key** and **API secret** from https://developers.kite.trade/ (the developer console).
- Chrome 116 or newer, and the `rp-frontend` checkout (LOCAL_SETUP.md sections 1-2).

## 2. Build and load the extension

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm --filter @ocl/extension build
```

Chrome -> `chrome://extensions` -> Developer mode on -> **Load unpacked** -> choose
`rp-frontend/extension/dist`. Check the ID is **`meifdjhfogjajeieamkoadpeigcaglpp`**.

Use a separate Chrome profile for this test if you can (keeps the test vault apart from daily use).

## 3. Register the redirect URL on your app

1. Open the side panel (toolbar icon -> **Open app**) -> **Kite connection** -> **Set up Kite
   connection**.
2. Step 2 of the wizard shows the redirect URL. It must be exactly
   `https://meifdjhfogjajeieamkoadpeigcaglpp.chromiumapp.org/` (with the trailing slash).
3. In the developer console, open your app and set **Redirect URL** to that value (Copy button).
   Save. If the console requires an IP address, enter your current public IP.

## 4. Save the keys

Continue the wizard: paste the API key and API secret, choose a vault passphrase (12+ characters,
write it down somewhere safe), tick the confirmation, **Save to vault**. Expected: "Nothing left this
browser."

## 5. Connect

1. Back on the Kite card, press **Connect Kite**.
   - If it asks for the vault passphrase (e.g. after a browser restart), enter it.
2. A Kite login window opens on `kite.zerodha.com`. Log in with your Zerodha user id, password and
   2FA **in that window** (never type them into the extension).
3. Expected result: the window closes and the card says **Connected to Kite as XX••YY** (first two and
   last two characters of your Kite user id).

Optional checks:

| Check | How | Expected |
|---|---|---|
| Cancel | Press Connect Kite, then close the Kite window | "The Kite login was cancelled." Pressing Connect again works |
| Wrong secret | Only if you want: set up a second test profile with a deliberately wrong secret | "Kite rejected the login. Check that the API secret matches your app" |
| Nothing stored that should not be | `chrome://extensions` -> the extension -> "service worker" -> DevTools -> Application -> Storage: inspect `chrome.storage.session` key `kite.session` | Only `v`, `accessToken`, `apiKey`, `kiteUserId`, `loginAt`. No `enctoken`, `public_token`, email or name. (Do not copy the values anywhere.) |
| No other servers | Service-worker DevTools -> Network during Connect | Only `kite.zerodha.com` (login window) and `api.kite.trade` (`session/token`, `user/profile`). Nothing to our backend. |
| Console clean | Service-worker DevTools -> Console | No errors |

## 6. What to report back

Copy this and fill it in (no secrets):

```
Manual Kite test - date:
Chrome version:
App plan: Connect / Personal
Redirect URL accepted by the console: yes / no (error text:)
Login window opened kite.zerodha.com: yes / no
Result text on the card: (e.g. "Connected to Kite as AB••34" - masked only)
Cancel check: ok / not done / problem:
kite.session contained only the 5 fields: yes / no / not checked
Network showed only kite.zerodha.com + api.kite.trade: yes / no / not checked
Any error message shown (exact text):
Service-worker console errors (text only, no tokens):
```

This closes the open EXTERNAL_FACTS item "Redirect to chromiumapp.org accepted by Kite" (end-to-end
login) and tells us whether data calls from a non-whitelisted IP work later (B-4, Step 4.4).

## 7. Clean up (optional)

- Disconnect arrives in a later step; until then, removing the extension or restarting the browser
  clears the Kite session (`storage.session`).
- To remove the saved keys: remove the extension (this deletes its local data) or wait for the vault
  "reset" screen.
- You can also revoke the session from Kite's side by logging out of Kite web / changing the app's
  secret in the developer console.
