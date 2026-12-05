# Performance Audit

**Step 11.2 — 2026-12-05.** Measurements were taken on the local Windows
checkout. No optimization was made; this audit records baselines and blockers.

## Environment and method

| Item | Value |
|---|---|
| OS / CPU / RAM | Windows 10 Home Single Language 10.0.19045 / Intel Core i5-8250U @ 1.60 GHz / 7.90 GiB visible RAM |
| Node / pnpm | Node v23.11.0 / pnpm 12.26.0 |
| Toolchain note | Workspace requires Node `>=22.13.0 <23`; these measurements ran on unsupported Node 23 and pnpm 12.26.0 rather than the pinned 12.21.0. |
| Market test | Existing [marketDataReview.test.ts](../extension/test/performance/marketDataReview.test.ts), extended from six hours to a full 6h15m simulated session. Mock websocket; 63 subscribed instruments (62 options + spot); one full tick frame per simulated second; recenter every 60 simulated seconds. |
| Bundle | Production Vite build with `--manifest`; entry sizes traverse transitive static imports and CSS. Gzip column is the sum of individually gzipped emitted assets. HTML/manifest excluded; worker assets listed separately. Shared chunks count in each entry that imports them. |

## Measurements

### Tick throughput, tasks, memory, and IndexedDB

| Metric | Measurement |
|---|---:|
| Simulated session | 6.2503 hours (22,501 seconds) |
| Subscribed instruments | 63 |
| Tick frames / delivered batches | 22,501 |
| Processed ticks | 1,417,563 (63 ticks per simulated second) |
| Harness throughput | ~556,780 ticks/s, calculated over the test body's 2.546 s wall time; synthetic in-process rate, not Kite/network throughput |
| Maximum synchronous frame processing | 2.3059 ms |
| Maximum synchronous batch update | 3.7099 ms |
| Segments over 50 ms | 0 in the isolated run |
| Node worker heap samples | 18.40, 19.93, 28.09, 17.52, 22.82, 28.20, 17.53 MiB at hour 0 through hour 6 |
| Sampled heap range / final delta | 17.52-28.20 MiB / -0.87 MiB from hour 0 to hour 6 |
| Forced-GC memory delta | Not available: `global.gc` is not exposed inside the Vitest worker (`heapGrowthAfterGcMiB: null`). |
| IndexedDB object-store writes during this workload | 0 `add`/`put`/`delete`/`clear` calls; 0 bytes of growth observed in this quote-update test |
| Retained option quotes / subscription leaks | 62 / 0 failed leak checks |

These are Node/Vitest mock measurements, not Chrome renderer/extension-process
memory or browser-observed long tasks. The 50 ms count instruments synchronous
frame and batch callbacks, not Chrome's `PerformanceObserver`. The IndexedDB
result is scoped to the simulated live quote path; it does not measure instrument
imports or other stores. The production tree has no snapshot writer for
`oi_snapshots` at this audit point, so a full-day snapshot-store growth number is
not yet available.

The test ran **1/1 passed** with the figures above. A full-suite run in Step 11.1
observed 15 segments over 50 ms (maximum frame 138.735 ms, batch 196.735 ms)
under concurrent test load; the isolated result is not representative of a
busy Chrome session or concurrent system load.

### Production bundle sizes

| Entry | JS + CSS, raw | JS + CSS, gzip |
|---|---:|---:|
| Side panel | 569.37 KiB | 176.90 KiB |
| Options | 300.06 KiB | 91.79 KiB |
| Popup | 150.50 KiB | 47.93 KiB |
| Offscreen page | 142.39 KiB | 42.99 KiB |
| Background service worker | 203.80 KiB | 63.34 KiB |
| Instruments worker (offscreen asset) | 137.58 KiB | 38.58 KiB |
| Ping worker (offscreen asset) | 118.97 KiB | 32.15 KiB |

Production build completed successfully (543 modules transformed; 6.88 s on
the first build), and `scan-bundle.mjs` passed: **23 files, 16 rules**. Sizes
are emitted bytes, not browser transfer measurements. Brotli and Chrome cache
effects were not measured.

### Backend auth p95 under load

**Not measured — no latency number is claimed.** The API health endpoint on
`localhost:8080` was unavailable, Docker is not installed, and the prescribed
local MySQL/Mailpit stack could not be brought up. No auth credentials or
requests were sent. Thus there are no p95, 5xx-rate, 429, or connection-pool
results.

The existing load-test strategy targets login p95 < 800 ms at 20 requests/s
and requires valid/invalid login, refresh, registration/verification, and `/me`
scenarios. Per [ADR-020](./DECISIONS.md), Gatling was rejected and load
testing is manual by the owner; no Gatling/k6 dependency or automated load-test
tool was introduced here. Run those scenarios on the available Docker Compose
stack or staging host to complete this section.

## Changes and remaining limits

- No performance optimization was applied, so there is no before/after
  optimization claim.
- The only code change was extending the existing mock workload to the full
  6h15m session and asserting that duration.
- Browser-level memory/long-task measurement and backend auth load results
  remain unverified in this environment.
