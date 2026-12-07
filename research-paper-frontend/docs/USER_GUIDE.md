# User Guide

Hinglish mein yeh guide Option Chain Learning Tool ko use karne ke steps aur
har metric ka plain-language meaning batati hai. Ye tool educational hai:
trade, buy/sell recommendation, or order guarantee nahi deta.

## 1. Account (optional)

Account zaroori nahi hai. Kite setup, chain, analytics aur local data account
ke bina bhi browser mein kaam kar sakte hain.

### Create account

1. Toolbar icon par click karein, phir **Open app**.
2. Side panel mein **Create account** kholein.
3. Email, password aur optional display name daalein.
4. Terms aur Privacy Policy accept karein.
5. Inbox mein verification link kholein aur **Verify** karein.

Password kam se kam 12 characters aur verification email ki zarurat hoti hai.

### Sign in aur password reset

- Sign in ke liye email/password enter karein.
- Forgot password par request bhejne ke baad, agar account exists ho to reset
  link email mein milegi.
- Reset link open karke new password set karein.

### Sessions aur deletion

Account screen signed-in devices/sessions dikhati hai. Aap ek session revoke
kar sakte hain ya sab other devices sign out kar sakte hain.

Account delete request se synced account data aur preferences delete hone
ka grace-period flow shuru hota hai. Kite keys, vault, journal aur market
data browser mein rehte hain aur account deletion se automatically nahi
udate; Settings se separately clear karna hota hai.

## 2. Kite Connect setup

### Plan aur current price

Live market data ke liye paid Kite Connect app chahiye. Is build mein
Connect plan ki approximate listed price Rs 500/month per app dikhayi ja
sakti hai, GST confirmation available nahi hai. **Use hone se pehle
[Zerodha current API pricing](https://support.zerodha.com/) verify karein**
kyunki price aur conditions change ho sakte hain.

Free Personal plan live/historical market data ke liye available nahi hai.

### App banana

1. Side panel mein **Set up Kite connection** open karein.
2. Connect app check karein aur Next karein.
3. Zerodha developer console me app banayein.
4. Extension jo redirect URL dikhaye, exactly copy karke app ke redirect
   field me paste karein, trailing slash bhi same rakhein.
5. API key aur API secret enter karein.

API secret ko share na karein aur screenshot/DevTools/network export mein
mat daalein. This tool never places or submits an order.

## 3. Vault aur passphrase

Vault encrypted local store hai. Same passphrase se Kite aur optional Gemini
keys protect hoti hain.

- 600,000+ PBKDF2 work-factor ke saath AES-GCM encryption use hota hai.
- Passphrase strong aur memorable rakhein.
- Passphrase recovery nahi hoti. Bhool jaane par vault reset karke key dobara
  enter karni padegi.
- Wrong passphrase ko short wait se limit kiya ja sakta hai.
- **Lock vault** se encrypted secrets unlock state se hat jaate hain.
- Vault remove/reset ke baad Kite aur Gemini keys browser se mit jaate hain.

Vault passphrase backend ko nahi bheja jaata.

## 4. Connect aur option chain

1. Vault setup ke baad **Connect Kite** karein.
2. Kite login/2FA Zerodha ki official website par complete karein.
3. **Download now** se instruments load karein.
4. Underlying aur expiry choose karein.
5. Chain **Calls (CE) | Strike | Puts (PE)** format mein dikhti hai.

LIVE data tab tak updated hota hai jab:

- Kite connection connected ho,
- WebSocket connected ho,
- market open ho, aur
- latest ticks fresh ho.

Closed/holiday market mein stale ya saved data ko live mat samjhein.

## 5. Metrics ka plain-language meaning

### PCR - Put/Call Ratio

**Formula:** Put OI / Call OI.

PCR 1.30 means for this selected expiry/window, calls ke comparison mein
puts ka OI 30% zyada hai. Call/Put volume ka ratio bhi separately number
as a ratio 1.30 dikh sakta hai. CE=zero ho to result n/a hota hai.

Scope (full expiry ya visible window) aur data-as-of time zaroor dekhein.

### Max Pain

Har listed strike par calls aur puts ke possible settlement payout ko
calculate kiya jaata hai. Sabse chhota payout jiske strike par aata hai,
woh **Max Pain** hai.

Ye expiry-settlement par option writers ka estimated minimum total payout
dikhata hai; future price prediction nahi hai.

Lot handling ya OI units unavailable hon to result partial ya n/a ho sakta hai.

### OI Change

**Formula:** Current OI - previous close OI.

Positive number OI badhne ka matlab hai; negative number OI kam hone ka
matlab. Baseline usually previous close snapshot ya historical candle hoti
hai aur UI source bhi dikhata hai.

### OI Build-up

Price aur OI, dono ke direction se classification hoti hai:

| Price | OI | Reading |
|---|---|---|
| Up | Up | Long Build-up |
| Down | Up | Short Build-up |
| Up | Down | Short Covering |
| Down | Down | Long Unwinding |
| Thresholds fail | - | Neutral |

Configured 1% price aur 2% OI moves jaise technical assumptions hain;
missing/zero/low-confidence data neutral ya unavailable ho sakta hai.

### Support aur Resistance

Highest put OI wale strikes support-like levels aur highest call OI wale
strikes resistance-like levels ke roop mein dikhaye ja sakte hain.

Ye sirf current OI concentration hain. Inhe guaranteed support/resistance,
target, ya buy/sell trigger mat samjhein.

### Market stance

Stance PCR, spot-vs-max-pain aur build-up balance ko deterministic
technical reading mein combine karta hai. Values:

- Bullish / Strong / Neutral / Weak / Bearish
- Insufficient data agar required inputs missing hon

Ye descriptive label hai, forecast ya advice nahi.

Har metric ke saath **How is this calculated?** reference aur **Data as of**
time available ho to use karein.

## 6. AI setup

AI optional aur off-by-default hai.

1. Side panel se **Settings** open karein.
2. **AI** section mein billing tier choose karein:
   - Free/unpaid
   - Paid with active billing
   - Not sure (free/unpaid treated)
3. Google Gemini terms aur warning poori tarah padhein.
4. Data-use consent ke checkbox ko select karein.
5. Apni Gemini API key aur model ID enter karein.
6. **Test key** karein, phir **Enable** karein.

### Free-tier warning

Unpaid/free Gemini API usage ke liye Google ki terms ke mutabik submitted
content aur answers Google products/services improve karne ke liye use ho
sakte hain aur human reviewers read/annotate/process kar sakte hain.

Paid Cloud billing account ke terms alag ho sakte hain. Google ke terms
time ke saath badal sakte hain, isliye current
[Gemini API terms](https://ai.google.dev/gemini-api/terms) verify karein.

Sensitive, confidential, personal ya account information AI question mein
mat daalein.

AI context mein only market snapshot fields jaise underlying, expiry,
freshness, PCR, max pain, support/resistance, build-up aur stance aa sakte
hain. Account identity, Kite login data, Kite/Gemini secrets aur journal
data context schema ka part nahi hain.

AI answer educational/explanatory hai. It can be wrong or incomplete; always
verify with source data and official documents.

## 7. Alerts

Alerts tab visible hai, aur app data model mein alert-log storage bhi define
hai, lekin is build mein alert-rule UI/evaluation features ka complete
implementation available nahi dikhai deti.

- Alert rule create, edit, cooldown aur notification controls ko is build
  release ke completed feature mat samjhein.
- Tab me live rule builder aur fired notifications milne tak no-action
  limitation iske liye fallback hai.

## 8. Journal

Journal tab visible hai aur browser IndexedDB me journal record schema
available hai. Is build me complete paper-trade entry/CSV export UI ka
implementation verify nahi hua hai.

Manual entry, P&L summary ya CSV export ko completed feature mat samjhein
jab tak UI me clearly available na ho. Any future entry ko **PAPER** label
ke saath trade journal ke liye use karna intended hai.

## 9. FAQ

**Kya tool orders place karta hai?**  
Nahi. Tool read-only hai aur buy/sell advice nahi deta.

**Kya market data backend ko bheja jaata hai?**  
No. Kite keys/tokens aur market data browser mein rehte hain. Optional
account only account/auth/preferences ke liye hota hai.

**Kite se live data kyu nahi aa raha?**  
Paid Connect app, valid session, downloaded instrument list aur open market
check karein. Personal plan live data provide nahi karta.

**Vault bhool gaya to?**  
Vault reset karke Kite/Gemini keys dobara enter karni hoti hain. Passphrase
recover karne ka server-side mechanism nahi hai.

**AI answer kyu unavailable hai?**  
Vault unlock, valid key, enabled AI, internet, limits/cooldown aur market
context check karein. Key Test key se validate hoti hai.

**Data clear karne par kya hota hai?**  
Settings ka Clear local data market, snapshots, journal aur alert data clear
kar sakta hai. Encrypted Kite credentials is action se remove nahi hoti,
separate vault removal/reset required hai.

## 10. Limitations

- Real Kite/Gemini live credentials ke saath end-to-end validation is
  documentation step ka part nahi tha.
- Kite app redirect and live-plan behavior current console/Zerodha rules ke
  against final owner manual verification mangta hai.
- OI unit, previous-close fields aur exact Kite behavior some areas mein
  explicitly NOT VERIFIED hain.
- Analytics conventions aur stance thresholds technical assumptions hain;
  benchmark parity checked nahi hai.
- Alerts aur journal UI current build mein complete nahi hai.
- Account deletion, backups aur restore production operations live providers
  ke against verify nahi hain.
- AI answers are educational summaries, not forecasts or personalized advice.
- Browser data delete/uninstall/browser profile reset ke saath lost ho sakta
  hai; keep encrypted backups of keys only in a safe, user-controlled way.
