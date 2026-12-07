# User Guide

Hinglish mein yeh guide Option Chain Learning Tool ko use karne ke steps aur
metric meanings batati hai. Tool educational hai; buy/sell advice, trade
prediction, ya order execution nahi deta.

## 1. Account

Account optional hai. Register se account created hota hai; email verification
link se address confirm hota hai. Sign in ke baad sessions aur account settings
manage ki ja sakti hain. Password reset, forgot password aur account deletion
same account flows me available hain.

Delete hone par Kite/Gemini keys, market data, vault aur journal browser
data rahenge; account deletion me unhe automatically clear nahi kiya jaata.

## 2. Kite Connect key

Live prices ke liye paid Kite Connect app chahiye. Approximate listed price
Rs 500/month per app ho sakti hai aur GST confirmation/price final exact
verification missing hai. **Challane se pehle
[Zerodha current API pricing](https://support.zerodha.com/) check karein.**

1. Kite developer console mein Connect app banayein.
2. Extension ke display ki redirect URL exactly paste karein.
3. App ki API key aur API secret vault form mein enter karein.
4. Strong passphrase create karein aur save karein.
5. Kite login/2FA official Kite window mein complete karein.

Free Personal plan live data provide nahi karta aur tool orders place nahi karta.

## 3. Vault

API key/secret aur Gemini key browser ke encrypted vault me rehte hain.
Vault AES-GCM se protect hota hai aur passphrase PBKDF2 se derived key use
karti hai. Passphrase bhoolne par server se recovery nahi hoti; vault reset
karke keys dobara add karni hoti hain.

Lock vault se secrets locked state mein chali jaati hain. Clear local data
vault credentials ko separate action ke bina remove nahi karta.

## 4. Chain aur metrics

- **PCR:** Total puts / total calls for selected scope. CE sum zero ho to n/a.
- **Max pain:** Listed strike jis par estimated option-writer payout minimum ho.
- **OI change:** Current OI - previous close OI.
- **Build-up:** Price/OI direction se Long Build-up, Short Build-up,
  Short Covering, Long Unwinding ya Neutral.
- **Support:** Highest put-OI strikes.
- **Resistance:** Highest call-OI strikes.
- **Stance:** PCR, spot-vs-max-pain aur build-up balance ki descriptive
  technical reading; prediction/advice nahi.

Har metric ke formula/reference aur Data as of timestamp dekhein.

## 5. AI

AI off by default hai. Settings > AI mein key aur billing tier set karein,
Google terms warning aur consent accept karein, phir Test key enable karein.

Unpaid/free Gemini usage ke terms submit ki gayi content/answers ko Google
product improvement ke liye use aur human review ke liye allow kar sakte
hain. Paid billing ke terms alag ho sakte hain. Sensitive, confidential aur
personal information mat bhejein.

Full terms:
[Gemini API terms](https://ai.google.dev/gemini-api/terms).

## 6. Alerts aur Journal

Alerts aur Journal tabs visible hain aur browser storage schemas exist karte
hain. Complete alert-rule UI, notification evaluation, paper-journal entry
workflow aur CSV export ko is build ki confirmed user feature mat samjhein
jab tak UI mein available na ho.

## 7. FAQ aur limitations

- Live data paid Kite app aur valid session par depend karta hai.
- Real Kite/Kite-plan behavior aur redirect flow current manual verification
  mangta hai.
- OI units aur previous-close behavior ke kuch areas NOT VERIFIED hain.
- Stance aur analytics thresholds documented technical assumptions hain.
- AI answers educational hain aur wrong/incomplete ho sakti hain.
- Alerts/journal complete UI nahi hai.
- No order is placed by this tool.
