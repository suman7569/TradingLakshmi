# Analytics Engine Design (exact formulas)

Step 1.5 - 2026-11-29. Exact definitions, formulas, edge cases and worked
examples for the analytics engine (ANA-01..06 and ATM selection for MKT-04).
Every worked example below is a **unit-test fixture**: the numbers were
computed by hand and then re-checked by an independent script (see report).

Tags: `[TA]` technical assumption, `[UBD]` unresolved business decision,
`[PI]` proposed improvement, `NOT VERIFIED`.

Note: the owner's pack gave Step 1.6 before 1.5. This document fixes the stance
label set to the owner's five labels; AI_DESIGN.md section 4.2 is updated to
match (see report).

## 0. Engine rules

| Rule | Detail |
|---|---|
| Location | `packages/analytics/` - pure TypeScript, no DOM, no `chrome.*`, no `fetch`, no timers, no `Date.now()` (time is an input), no randomness |
| Purity | Every metric is a pure function `(input, config) -> output`; same input -> same output, bit for bit |
| Typed I/O | zod schemas for every input and output (`ChainSnapshotSchema`, `AnalyticsConfigSchema`, one output schema per metric); inputs are parsed once at the worker boundary, functions receive typed values |
| Runs in | Web Worker in the offscreen document (ADR-005); also in Node for tests |
| Exact arithmetic | Money and OI are integers: **prices and strikes in paise** (`Math.round(rupees * 100)` at the boundary), **OI and volume in units as Kite reports them**. Comparisons against thresholds use **integer cross-multiplication**, never float division then compare, so results never depend on floating-point rounding. Max-pain sums use `BigInt` (section 2.3). Ratios shown to users are computed as floats only at the end, for display. |
| Missing data | `null` means unavailable. It is never replaced by 0. Every output carries `missing`/`partial` flags so the UI can say "n/a" or "partial data". |
| Config | All thresholds, weights, band edges and window sizes come from `analytics.v1.json` (A5), each with a `classification: "Technical assumption"` field where it is ours, not an external fact. |
| Wording | Output is codes and numbers; display text lives in the UI string table, reviewed against A4 (no advice, no predictions). |

### 0.1 Input schema (summary)

```ts
// packages/analytics/src/schema.ts (sketch)
const Paise = z.number().int();                 // rupees x 100
const Qty = z.number().int().nonnegative();     // OI / volume in Kite units
const Side = z.object({
  oi: Qty.nullable(),
  volume: Qty.nullable(),
  ltp: Paise.nonnegative().nullable(),          // last traded price
  prevClose: Paise.nonnegative().nullable(),    // previous session close price (build-up)
  prevOi: Qty.nullable(),                       // previous session closing OI (section 3)
  prevOiSource: z.enum(['OWN_CLOSE_SNAPSHOT', 'HISTORICAL_DAY_CANDLE', 'UNAVAILABLE']),
  lotSize: z.number().int().positive(),         // from instruments dump (A5)
});
export const ChainSnapshotSchema = z.object({
  underlying: z.string(), expiry: z.string(),   // 'YYYY-MM-DD'
  asOf: z.string().datetime(),                  // input, not read from a clock
  spot: Paise.positive().nullable(),
  oiUnit: z.enum(['UNITS', 'CONTRACTS']),       // how Kite reports OI - NOT VERIFIED, see 2.2
  rows: z.array(z.object({ strike: Paise.positive(), ce: Side.nullable(), pe: Side.nullable() }))
          .refine(strictlyAscendingUniqueStrikes),
});
```

### 0.2 Window (used by PCR and optionally S/R)

- `FULL_EXPIRY`: all rows of the expiry.
- `VISIBLE_WINDOW`: rows with index `i` such that `|i - atmIndex| <= windowStrikes`
  (config, default 10 `[TA]`), counted **by position in the sorted strike
  list**, so uneven strike gaps are handled naturally. Truncated at the ends.
- Every output reports which scope it used (ANA-01 "scope must be shown").

### 0.3 Shared example dataset D1

Used by sections 1, 2, 5, 6, 7. Strikes in rupees for readability (the engine
stores paise). Spot = 123. Lot size 75 for every contract.

| Strike | CE OI | PE OI | CE volume | PE volume |
|---|---|---|---|---|
| 100 | 10 | 60 | 5 | 20 |
| 110 | 20 | 90 | 15 | 35 |
| 120 | 50 | 70 | 40 | 25 |
| 130 | 80 | 30 | 30 | 10 |
| 140 | 40 | 10 | 10 | 10 |
| **Sum** | **200** | **260** | **100** | **100** |

ATM for D1 (section 7) = 120 (index 2). Visible window with `windowStrikes = 1`
= strikes 110, 120, 130.

---

## 1. PCR - put-call ratio (ANA-01)

**Definition.** Ratio of total put open interest to total call open interest
over a window; the volume version uses traded volume instead of OI.

**Formula.**

```
PCR_OI  = sum(PE.oi over rows in window)     / sum(CE.oi over rows in window)
PCR_Vol = sum(PE.volume over rows in window) / sum(CE.volume over rows in window)
```

**Inputs and units.** OI and volume in Kite units (integers); result is a
dimensionless ratio. Display rounded to 2 decimals (half away from zero `[TA]`).

**Edge cases.**

| Case | Result |
|---|---|
| Denominator (sum of CE) = 0 | `value: null`, reason `ZERO_CALL_SIDE`; shown as **"n/a"**. Never `Infinity`, never `NaN`. |
| Numerator 0, denominator > 0 | `0` (valid) |
| A row's OI (or volume) is null | Row excluded from **both** sums; `partial: true`, `excludedRows: n` |
| All rows null on a side | `value: null`, reason `NO_DATA` |
| Empty window | `value: null`, reason `NO_DATA` |
| Band comparisons (stance, section 6) | Integer test `putSum * 1000 >= edgeMilli * callSum`, so 260/200 vs edge 1.300 is exact |

**Convention source.** Common market definition of PCR (put OI / call OI);
used by exchanges' and brokers' option-chain tools. Not taken from an official
document available to the agent - recorded in EXTERNAL_FACTS as a convention
(NOT VERIFIED against an official definition). Scope choice (full vs window)
is ours, shown in the UI.

**Worked example (D1).**

| Scope | Put sum | Call sum | Exact | Display |
|---|---|---|---|---|
| FULL_EXPIRY, OI | 260 | 200 | 1.3 | 1.30 |
| FULL_EXPIRY, volume | 100 | 100 | 1.0 | 1.00 |
| VISIBLE_WINDOW (110-130), OI | 90+70+30 = 190 | 20+50+80 = 150 | 19/15 = 1.2667 | 1.27 |
| VISIBLE_WINDOW (110-130), volume | 35+25+10 = 70 | 15+40+30 = 85 | 14/17 = 0.8235 | 0.82 |

Edge fixture E1: CE OI all 0, PE OI sum 50 -> `{value: null, reason: "ZERO_CALL_SIDE"}`, display "n/a".
Edge fixture E2: row 120 CE OI = null -> FULL_EXPIRY OI: put sum excludes row 120
(260 - 70 = 190), call sum 150 -> 1.2667, `partial: true, excludedRows: 1`.

**Invariants (property tests).** `value === null || value >= 0`; never
`Infinity`/`NaN`; swapping CE and PE gives `1/value` when both sums > 0;
multiplying every OI by the same k > 0 leaves the value unchanged; adding a
row with zero OI on both sides leaves it unchanged.

---

## 2. Max pain (ANA-02)

**Definition.** The expiry settlement price S, chosen among the listed strikes,
at which the total intrinsic value that option **writers** would have to pay
to option holders is smallest.

### 2.1 Formula

For each candidate S in the strike set of the expiry:

```
Payout(S) = sum over all strikes K of
              m_CE(K) * CE.oi(K) * max(0, S - K)      (calls in the money if S > K)
            + m_PE(K) * PE.oi(K) * max(0, K - S)      (puts in the money if S < K)

MaxPain   = argmin over S of Payout(S), ties broken by 2.4
```

### 2.2 Lot handling

- `m(K)` converts OI to underlying units:
  - `oiUnit = UNITS` (OI already counts units of the underlying): `m = 1`.
  - `oiUnit = CONTRACTS`: `m = lotSize(K)` from the instruments dump (A5).
  - **Which unit Kite uses for derivative OI is NOT VERIFIED** (added to
    EXTERNAL_FACTS); `oiUnit` is config + a check in Step 5.x against a real
    quote. Until verified the engine takes it as an input.
- When every contract of the expiry has the same lot size (normal case),
  `m` is a constant factor: it scales `Payout(S)` but **does not change the
  argmin**, so the max-pain strike is the same either way. It only matters
  for the rupee amount shown on the payout curve.
- If lot sizes differ inside one expiry (e.g. after a lot-size revision),
  per-contract `m(K)` keeps the result correct.
- Payout in rupees for display = `Payout / 100` (strikes are in paise).

### 2.3 Inputs, units, exactness

Strikes and S in paise (integers), OI integers, `m` integer -> every term is an
integer. Worst case per term ~ 1e9 units x 1e8 paise = 1e17, which exceeds
`Number.MAX_SAFE_INTEGER` (about 9.0e15), so the sum is computed with
**`BigInt`**. Cost is O(n^2) for n strikes (n of a few hundred -> under 1e5
multiplications; fine in a worker, recomputed at most once per batch, F5).

### 2.4 Edge cases and tie rule

| Case | Result |
|---|---|
| Scope | Full expiry (all strikes), not the visible window (ANA-02) |
| Candidate set | Only listed strikes of that expiry (S is an element of the strike set) |
| Row OI null | Treated as unavailable: row's contribution skipped, `partial: true`; if more than `maxPain.maxNullShare` (config, default 0.2 `[TA]`) of OI cells are null -> `value: null`, reason `TOO_MUCH_MISSING` |
| All OI zero / no OI | Every `Payout(S) = 0` -> `value: null`, reason `NO_OPEN_INTEREST` (a minimum of zero everywhere is meaningless) |
| Single strike | That strike (trivial) |
| **Tie (equal minimum payout)** | 1) strike **nearest to spot** (`|S - spot|` smallest); 2) if still tied (spot exactly halfway) **the lower strike** `[TA]`; 3) if spot is null, the lower strike `[TA]` |

**Convention source.** Widely used "max pain" definition (option-writer payout
minimised at expiry). Not from an official exchange document; NOT VERIFIED
against an official definition (EXTERNAL_FACTS). Tie rule is ours (ANA-02
`[TA]`).

### 2.5 Worked example (D1, OI as units, m = 1)

| S | Call payout (sum CE.oi x (S-K) for K < S) | Put payout (sum PE.oi x (K-S) for K > S) | Payout(S) |
|---|---|---|---|
| 100 | 0 | 90x10 + 70x20 + 30x30 + 10x40 = 900+1400+900+400 = 3600 | **3600** |
| 110 | 10x10 = 100 | 70x10 + 30x20 + 10x30 = 700+600+300 = 1600 | **1700** |
| 120 | 10x20 + 20x10 = 200+200 = 400 | 30x10 + 10x20 = 300+200 = 500 | **900** |
| 130 | 10x30 + 20x20 + 50x10 = 300+400+500 = 1200 | 10x10 = 100 | **1300** |
| 140 | 10x40 + 20x30 + 50x20 + 80x10 = 400+600+1000+800 = 2800 | 0 | **2800** |

**Max pain = 120** (payout 900). With `oiUnit = CONTRACTS` and lot 75 every
payout is x75 (3600 -> 270000, ..., 900 -> 67500) and max pain is still 120.

**Tie fixture D2.** Strikes 100, 110, 120; CE OI = (10, 0, 0); PE OI = (0, 0, 10).

| S | Call payout | Put payout | Payout |
|---|---|---|---|
| 100 | 0 | 10x(120-100) = 200 | 200 |
| 110 | 10x(110-100) = 100 | 10x(120-110) = 100 | 200 |
| 120 | 10x(120-100) = 200 | 0 | 200 |

All three tie at 200.
- spot 114 -> distances 14, 4, 6 -> **110**
- spot 119 -> distances 19, 9, 1 -> **120**
- spot 115 -> distances 15, 5, 5 -> tie 110/120 -> lower -> **110**
- spot null -> lower strike of the tied set -> **100**

Edge fixture E3: all OI 0 -> `{value: null, reason: "NO_OPEN_INTEREST"}`.

**Invariants.** Result (when not null) is an element of the strike set;
`Payout(S) >= 0` for all S; `Payout(maxPain) <= Payout(S)` for every S;
scaling all OI by k > 0 does not change the result; the result lies between
the lowest and highest strike; adding a strike with zero OI on both sides never
changes `Payout` at existing strikes.

---

## 3. OI change (ANA-03)

**Definition.** Change in open interest of one contract since the previous
trading session's close.

**Formula.**

```
OIChange     = OI_now - OI_prevDayClose
OIChangePct  = OIChange / OI_prevDayClose * 100      (display only; null when OI_prevDayClose = 0)
```

**Source of `OI_prevDayClose` - in this order (never a fake 0):**

| # | Source | When used | Status |
|---|---|---|---|
| 1 | **Own snapshot at close**: the last `oi_snapshots` record of the previous trading day with `ts >= close time - snapshotIntervalSec` (DATA_DESIGN 3.4) | The extension was running near the previous close | Own data |
| 2 | Kite quote field | **Not available**: EXTERNAL_FACTS A "Quote OI field name" (verified 2026-11-28) says the quote has `oi`, `oi_day_high`, `oi_day_low` and **no previous-day OI field** | Excluded |
| 3 | **Historical day candle with `oi=1`** for the previous trading day (KITE_INTEGRATION_DESIGN K9; candle includes `oi`, EXTERNAL_FACTS A "Historical candles", verified) | Source 1 missing and K9 enabled (needs historical max-range fact, O-4) | Official API |
| 4 | **Unavailable** | Neither exists | `OIChange: null`, `prevOiSource: "UNAVAILABLE"`, shown as "n/a" |

The baseline used is always shown ("vs previous close (own snapshot)", "vs
previous close (Kite daily candle)") - ANA-03 rule. Intraday baseline ("vs a
chosen snapshot", ANA-03) uses the same formula with `OI_baseline` from the
chosen `oi_snapshots` record.

**Edge cases.** `OI_now` null -> null; `OI_prevDayClose = 0` -> `OIChange =
OI_now`, `OIChangePct = null` (shown "new"); new contract listed today ->
source 4 unless a candle exists; negative change is valid.

**Convention source.** Standard definition (difference of OI between two
times). Baseline order is ours `[TA]`.

**Worked example.**

| Contract | OI_now | Prev close OI | Source | OIChange | OIChangePct |
|---|---|---|---|---|---|
| 120 CE | 50 | 40 | OWN_CLOSE_SNAPSHOT | **+10** | **+25.00 %** |
| 130 CE | 80 | 100 | HISTORICAL_DAY_CANDLE | **-20** | **-20.00 %** |
| 110 PE | 90 | 0 | OWN_CLOSE_SNAPSHOT | **+90** | **null ("new")** |
| 140 PE | 10 | - | UNAVAILABLE | **null ("n/a")** | **null** |

**Invariants.** `OIChange === null` iff `OI_now` or the baseline is null;
`OI_now = baseline + OIChange` whenever both exist; the function never returns
0 when the baseline is missing.

---

## 4. OI build-up classification (ANA-04)

**Definition.** For each contract, classify the combination of price change
and OI change since the previous close.

**Formula.**

```
dP = LTP_now - prevClose          (paise)       dOI = OI_now - OI_prevDayClose   (section 3)

pricePasses = |dP|  * 10000 >= minPriceMoveBps * prevClose       (integer test)
oiPasses    = |dOI| * 10000 >= minOiMoveBps    * OI_prevDayClose   (integer test; see edge case for 0)

if not pricePasses or not oiPasses or dP == 0 or dOI == 0  -> NEUTRAL
else
  dP > 0 and dOI > 0  -> LONG_BUILD_UP
  dP < 0 and dOI > 0  -> SHORT_BUILD_UP
  dP > 0 and dOI < 0  -> SHORT_COVERING
  dP < 0 and dOI < 0  -> LONG_UNWINDING
```

**Inputs and units.** Prices in paise; OI integer units; thresholds in basis
points (`100 bps = 1 %`), config `buildUp.minPriceMoveBps` (default 100 =
1.00 %) and `buildUp.minOiMoveBps` (default 200 = 2.00 %) - **Technical
assumption**, adjustable. A move **equal to** the threshold passes (`>=`).

**`prevClose` source:** previous session closing price of the contract from
the Kite quote `ohlc.close` - whether that field is the previous session's
close for F&O contracts is **NOT VERIFIED** (EXTERNAL_FACTS); fallback = own
close snapshot `ltp`; else `UNAVAILABLE`.

**Edge cases.**

| Case | Result |
|---|---|
| `prevClose` null or 0, or `LTP_now` null | `UNAVAILABLE` (not NEUTRAL) |
| `OI_prevDayClose` null | `UNAVAILABLE` |
| `OI_prevDayClose = 0` and `OI_now > 0` | OI move treated as passing (from nothing to something); classify by signs |
| Below either threshold | `NEUTRAL` |

**Convention source.** The four-way price/OI matrix is the common market
convention for "build-up" (secondary sources; NOT VERIFIED against an official
definition - EXTERNAL_FACTS). Thresholds are ours.

**Worked example** (thresholds 100 bps price, 200 bps OI; prices in rupees):

| # | Prev close | LTP | dP % | Prev OI | OI now | dOI % | Label |
|---|---|---|---|---|---|---|---|
| a | 100.00 | 105.00 | +5.00 | 1000 | 1100 | +10.00 | **LONG_BUILD_UP** |
| b | 100.00 | 95.00 | -5.00 | 1000 | 1100 | +10.00 | **SHORT_BUILD_UP** |
| c | 100.00 | 104.00 | +4.00 | 1000 | 900 | -10.00 | **SHORT_COVERING** |
| d | 100.00 | 96.00 | -4.00 | 1000 | 950 | -5.00 | **LONG_UNWINDING** |
| e | 100.00 | 100.50 | +0.50 | 1000 | 1100 | +10.00 | **NEUTRAL** (price below 1 %) |
| f | 100.00 | 105.00 | +5.00 | 1000 | 1010 | +1.00 | **NEUTRAL** (OI below 2 %) |
| g | 100.00 | 101.00 | +1.00 | 1000 | 1020 | +2.00 | **LONG_BUILD_UP** (exactly at both thresholds - passes) |
| h | 100.00 | 105.00 | +5.00 | 0 | 500 | new | **LONG_BUILD_UP** (from zero OI) |
| i | 100.00 | 105.00 | +5.00 | null | 1100 | - | **UNAVAILABLE** |
| j | null | 105.00 | - | 1000 | 1100 | +10.00 | **UNAVAILABLE** |

Integer check for row g: `|dP| = 100 paise`, `100 x 10000 = 1,000,000 >=
100 x 10000 (prevClose 10000 paise) = 1,000,000` -> passes;
`|dOI| = 20`, `20 x 10000 = 200,000 >= 200 x 1000 = 200,000` -> passes.

**Summary counts** (used by stance and AI context) are counted per side over
the chosen scope: `{longBuildUp, shortBuildUp, shortCovering, longUnwinding,
neutral, unavailable}`.

**Invariants.** Exactly one label per contract; label is `UNAVAILABLE` iff a
required input is null (or prevClose = 0); swapping the sign of both dP and
dOI maps LONG_BUILD_UP <-> LONG_UNWINDING and SHORT_BUILD_UP <-> SHORT_COVERING;
raising a threshold can only turn a label into NEUTRAL, never into another class.

---

## 5. Support and resistance by OI (ANA-05)

**Definition.** OI-based levels: **support** = strikes with the highest put OI;
**resistance** = strikes with the highest call OI. Labelled "OI-based levels",
not predictions (A4).

**Formula.**

```
support    = top N rows by PE.oi, sorted by (PE.oi desc, |strike - spot| asc, strike asc)
resistance = top N rows by CE.oi, sorted by (CE.oi desc, |strike - spot| asc, strike asc)
N = config srLevels (default 3)
```

Scope: `FULL_EXPIRY` by default, `VISIBLE_WINDOW` selectable (config) `[TA]`.
Each level carries `{strike, oi, oiChangeSinceBaseline}` (section 3; null if
unavailable).

**Edge cases.** Rows with OI null or 0 are not eligible; fewer than N eligible
rows -> shorter list (never padded); spot null -> tie-break skips the distance
key and uses strike asc. No filter on side of spot (the owner's definition is
"highest OI"); `[PI]` optional filter "support only at or below spot,
resistance only at or above spot" as a config flag, off by default.

**Convention source.** Common market reading of OI concentrations; NOT
VERIFIED against an official definition. Tie rules are ours `[TA]`.

**Worked example (D1, spot 123, N = 3).**

| Rank | Support (PE OI) | Resistance (CE OI) |
|---|---|---|
| 1 | **110** (90) | **130** (80) |
| 2 | **120** (70) | **120** (50) |
| 3 | **100** (60) | **140** (40) |

**Tie fixture D3.** Spot 113; PE OI: 100 -> 50, 120 -> 50, 130 -> 20.
Distances: 100 -> 13, 120 -> 7. Support = **[120 (50), 100 (50), 130 (20)]**.
Second fixture: spot 110, PE OI 100 -> 50, 120 -> 50 (both distance 10) ->
strike asc -> **[100, 120]**.

**Invariants.** Lists contain distinct strikes from the strike set; OI values
non-increasing down the list; length <= N; every listed OI >= every unlisted
eligible OI on that side.

---

## 6. Market stance (ANA-06)

**Status: Technical assumption.** A documented, deterministic composite of
three readings. The owner asked for benchmark parity; the benchmark (PART A)
has **not** been provided (B-2), so parity cannot be checked - weights and
bands are ours and live in config.

**Output labels (owner's set):** `BEARISH`, `WEAK`, `NEUTRAL`, `STRONG`,
`BULLISH`, plus `INSUFFICIENT_DATA`.

**Wording rule (A4).** These labels describe **what the OI data shows**, never
what to do. UI text (string table, reviewed under U-10):

| Code | Display text |
|---|---|
| BULLISH | "OI data reading: Bullish - the data leans clearly positive" |
| STRONG | "OI data reading: Strong - the data leans somewhat positive" |
| NEUTRAL | "OI data reading: Neutral - no clear lean" |
| WEAK | "OI data reading: Weak - the data leans somewhat negative" |
| BEARISH | "OI data reading: Bearish - the data leans clearly negative" |
| INSUFFICIENT_DATA | "Not enough data for a reading" |

Always followed by the contributing reasons (each vote and its input value)
and the LEG-01 disclaimer: "Describes current option data. Not a forecast or
advice."

### 6.1 Votes

| Input | Vote rule (config, all `[TA]`) | Max abs vote |
|---|---|---|
| **V1 PCR band** (PCR_OI, scope from config, default FULL_EXPIRY) | PCR >= 1.300 -> **+2**; 1.100 <= PCR < 1.300 -> **+1**; 0.900 < PCR < 1.100 -> **0**; 0.700 < PCR <= 0.900 -> **-1**; PCR <= 0.700 -> **-2**. Integer test with milli-edges, e.g. `put*1000 >= 1300*call`. Null PCR -> input missing | 2 |
| **V2 spot vs max pain** | `d = (spot - maxPain) / spot`, threshold `maxPainBandBps` = 50 (0.50 %): `d >= +0.50 %` -> **-1**; `d <= -0.50 %` -> **+1**; else **0**. Integer test `(spot - maxPain) * 10000 >= 50 * spot`. Reading used by market convention: spot above max pain is commonly read as a downward pull, below as upward (secondary; NOT VERIFIED). Null spot or max pain -> missing | 1 |
| **V3 build-up balance** (counts from section 4, same scope) | `bull = CE.longBuildUp + CE.shortCovering + PE.shortBuildUp + PE.longUnwinding`; `bear = CE.shortBuildUp + CE.longUnwinding + PE.longBuildUp + PE.shortCovering`; `b = (bull - bear) / (bull + bear)`; `b >= 0.200` -> **+1**; `b <= -0.200` -> **-1**; else **0**. Integer test `(bull - bear) * 1000 >= 200 * (bull + bear)`. `bull + bear = 0` -> missing | 1 |

Why V3's grouping: call long build-up / short covering = call prices rising;
put short build-up / long unwinding = put prices falling - all read as positive
for the underlying; the mirror cases as negative (market convention, NOT
VERIFIED).

### 6.2 Score and label

```
weights (config, integers): wPcr = 4, wMaxPain = 2, wBuildUp = 4      [TA]
available = inputs whose vote is not missing
if count(available) < stance.minInputs (default 2)  -> INSUFFICIENT_DATA
num = sum over available of w_i * vote_i
den = sum over available of w_i * maxAbs_i
score = num / den          (in [-1, +1]; displayed to 2 decimals)

Label by integer tests (edges in milli, config):
  num * 1000 >=  600 * den  -> BULLISH
  num * 1000 >=  200 * den  -> STRONG
  num * 1000 >  -200 * den  -> NEUTRAL
  num * 1000 >  -600 * den  -> WEAK
  otherwise                 -> BEARISH
```

Edges: score exactly 0.60 -> BULLISH, exactly 0.20 -> STRONG, exactly -0.20
-> WEAK, exactly -0.60 -> BEARISH.

### 6.3 Worked examples

**S1 (D1).** PCR_OI = 260/200 = 1.30 -> `260*1000 = 260000 >= 1300*200 = 260000`
-> V1 = **+2**. Spot 123, max pain 120: `(123-120)*10000 = 30000 >= 50*123 = 6150`
-> V2 = **-1**. Build-up counts (given): CE {LBU 4, SBU 2, SC 3, LU 1}, PE {LBU 1,
SBU 4, SC 1, LU 1} -> bull = 4+3+4+1 = **12**, bear = 2+1+1+1 = **5**;
`(12-5)*1000 = 7000 >= 200*17 = 3400` -> V3 = **+1**.
`num = 4*2 + 2*(-1) + 4*1 = 10`, `den = 4*2 + 2*1 + 4*1 = 14`, score 0.71;
`10*1000 = 10000 >= 600*14 = 8400` -> **BULLISH**.

**S2.** PCR = 0.80 (put 80, call 100): not `>= 1100`; `80*1000 = 80000 <= 900*100 = 90000`
and `> 700*100` -> V1 = **-1**. Spot 99, max pain 100: `(99-100)*10000 = -10000 <= -50*99 = -4950`
-> V2 = **+1**. bull 2, bear 6: `(2-6)*1000 = -4000 <= -200*8 = -1600` -> V3 = **-1**.
`num = -4 + 2 - 4 = -6`, `den = 14`, score -0.43. Label tests with `num*1000 = -6000`:
`>= 600*14 = 8400`? no; `>= 200*14 = 2800`? no; `> -200*14 = -2800`? no;
`> -600*14 = -8400`? **yes** -> **WEAK**.

**S3 (missing input).** As S1 but max pain null -> V2 missing.
`num = 8 + 4 = 12`, `den = 8 + 4 = 12`, score 1.00 -> **BULLISH**.

**S4 (insufficient).** Only PCR available -> 1 input < minInputs 2 -> **INSUFFICIENT_DATA**.

**S5 (neutral).** PCR 1.00 (100/100) -> V1 **0**; spot 100.2, max pain 100:
`(10020-10000)*10000 = 200000` vs `50*10020 = 501000` -> inside band -> V2 **0**;
bull 5, bear 5 -> V3 **0**. `num = 0`, `den = 14` -> `0 > -2800` and `0 < 2800`
-> **NEUTRAL**.

**Invariants.** Output is one of the six codes; same input -> same output;
`-1 <= score <= 1`; flipping the sign of every vote maps BULLISH <-> BEARISH,
STRONG <-> WEAK, NEUTRAL -> NEUTRAL; INSUFFICIENT_DATA iff fewer than
`minInputs` available; output contains the list of votes and inputs (explainability).

---

## 7. ATM strike (MKT-04)

**Definition.** The listed strike nearest to the current spot price.

**Formula.** Over the **actual** strike list of the underlying + expiry (from
the instruments store, A5 - never `round(spot / gap) * gap`, because gaps
are uneven):

```
ATM = argmin over K in strikes of |K - spot|;  tie -> lower strike  [TA]
```

Implementation: binary search in the sorted list, compare the two neighbours.

**Edge cases.** Spot null -> `null`; empty strike list -> `null`; spot below
the lowest / above the highest strike -> the lowest / highest strike;
exactly on a strike -> that strike.

**Convention source.** Common definition (strike nearest to spot). Tie rule is
ours `[TA]` (MKT-04 requires it to be documented).

**Worked examples.**

| Strikes | Spot | Distances | ATM |
|---|---|---|---|
| 100, 110, 120, 130, 140 (D1) | 123 | 120 -> 3, 130 -> 7 | **120** |
| same | 125 | 120 -> 5, 130 -> 5 (tie) | **120** (lower) |
| same | 130 | 0 | **130** |
| same | 99 | below range | **100** |
| same | 150 | above range | **140** |
| 100, 105, 110, 120, 140 (uneven) | 131 | 120 -> 11, 140 -> 9 | **140** |
| same uneven | 112 | 110 -> 2, 120 -> 8 | **110** |
| [] | 123 | - | **null** |

**Invariants.** Result is an element of the strike list (or null); no other
strike is strictly nearer; monotone: if spot1 <= spot2 then ATM(spot1) <= ATM(spot2).

---

## 8. Configuration (`analytics.v1.json`)

```jsonc
{
  "schemaVersion": 1,
  "classification": "Technical assumption",   // every value below; owner may change
  "window":   { "windowStrikes": 10 },
  "pcr":      { "displayDecimals": 2, "defaultScope": "FULL_EXPIRY" },
  "maxPain":  { "maxNullShare": 0.2, "tieRule": "NEAREST_SPOT_THEN_LOWER" },
  "oiChange": { "baselineOrder": ["OWN_CLOSE_SNAPSHOT", "HISTORICAL_DAY_CANDLE"] },
  "buildUp":  { "minPriceMoveBps": 100, "minOiMoveBps": 200 },
  "supportResistance": { "levels": 3, "scope": "FULL_EXPIRY", "sideOfSpotFilter": false },
  "stance": {
    // Provenance label for the rule set; it does not affect calculations.
    "rulesetVersion": "stance-1.0",
    "minInputs": 2,
    "weights": { "pcr": 4, "maxPain": 2, "buildUp": 4 },
    "pcrBandsMilli": { "plus2AtOrAbove": 1300, "plus1AtOrAbove": 1100, "minus1AtOrBelow": 900, "minus2AtOrBelow": 700 },
    "maxPainBandBps": 50,
    "buildUpBalanceMilli": 200,
    "labelEdgesMilli": { "bullish": 600, "strong": 200, "weak": -200, "bearish": -600 }
  },
  "atm": { "tieRule": "LOWER" }
}
```

zod checks: band edges strictly ordered; weights positive integers; thresholds
non-negative; `levels >= 1`.

## 9. Fixtures for tests

The examples above become `packages/analytics/test/fixtures/*.json`:

| Fixture | Metric | Expected |
|---|---|---|
| D1 | PCR full OI / vol; window OI / vol | 1.3 / 1.0; 19/15 / 14/17 |
| E1, E2 | PCR edge | null ZERO_CALL_SIDE; 19/15 partial |
| D1 | Max pain | 120, payouts [3600, 1700, 900, 1300, 2800] |
| D1 x lot 75 | Max pain (CONTRACTS) | 120, payouts x75 |
| D2 (4 spots) | Max pain tie | 110, 120, 110, 100 |
| E3 | Max pain no OI | null NO_OPEN_INTEREST |
| OI-1..4 | OI change | +10/25 %, -20/-20 %, +90/null, null |
| a..j | Build-up | as table 4 |
| D1, D3 | S/R | as tables 5 |
| S1..S5 | Stance | BULLISH, WEAK, BULLISH, INSUFFICIENT_DATA, NEUTRAL |
| ATM table | ATM | as table 7 |

Property tests (fast-check or similar, chosen under W8 in the build step) cover
every "Invariants" paragraph with random chains.

## 10. Open items

| ID | Item |
|---|---|
| B-2 | Benchmark (PART A) missing - "benchmark parity" for stance cannot be checked |
| O-1 | Kite derivative OI unit (units vs contracts) - affects payout amount, not the max-pain strike |
| O-2 | Kite quote `ohlc.close` = previous session close for F&O contracts? (build-up price change) |
| O-3 | Conventions (PCR, max pain, build-up matrix, max-pain "pull" reading) recorded as secondary/NOT VERIFIED; official definitions welcome |
| U-10 / D7 | Stance display wording (SEBI) |
| - | All thresholds, weights and tie rules are Technical assumptions for owner review |
