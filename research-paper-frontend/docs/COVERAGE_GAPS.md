# Step 12.1 - Coverage and requirement gaps

Run date: 2026-12-05

## Results

| Suite | Result | Coverage |
|---|---|---|
| Frontend Vitest | 57 files, 669 tests passed | Lines 4,395/5,579 (78.77%); branches 2,805/3,890 (72.10%); statements 4,805/6,218 (77.27%); functions 1,029/1,427 (72.10%) |
| Backend JUnit | 198 tests passed, 0 failures/errors | JaCoCo lines 1,790/2,169 (82.53%); instructions 8,149/9,586 (85.01%); branches 361/497 (72.64%) |
| Backend Testcontainers | 52 tests errored before assertions | Docker is unavailable in this environment; `mvnw verify` therefore ends in failure. |

Frontend coverage includes 114 files with executable source lines (7 additional declaration-only files have no executable lines). The timing-sensitive market review test is intentionally excluded from coverage instrumentation; its separate run passed with 1,417,563 processed ticks, a 2.5385 ms maximum frame, a 2.3879 ms maximum batch, and zero synchronous segments over 50 ms.

The reported source-area figures are weighted by executable lines/branches:

| Source area | Lines | Branches |
|---|---:|---:|
| `packages/analytics/src` | 287/293 (97.95%) | 225/247 (91.09%) |
| `packages/shared/src` | 219/224 (97.77%) | 107/122 (87.70%) |
| `extension/src/options` and `extension/src/sidepanel` | 1,211/1,882 (64.35%) | 873/1,452 (60.12%) |
| `extension/src/core` | 2,566/2,800 (91.64%) | 1,518/1,873 (81.05%) |
| `extension/src/workers` | 0/24 (0%) | 0/10 (0%) |
| Background/offscreen/content entrypoints | 0/203 (0%) | 0/64 (0%) |

## Requirement crosswalk

The matrix in `REQUIREMENT_ANALYSIS.md` section 10 still contains its Step 0.1 “Missing” baseline. That table is not a current test inventory: its test IDs are planned IDs, not evidence that a specific requirement passed. The findings below use actual test execution and source coverage; they do not upgrade requirement status based on aggregate percentages.

| Requirement(s) | Test evidence | Gap / interpretation |
|---|---|---|
| ANA-04 | `packages/analytics/test/buildUp.test.ts`; new `packages/analytics/test/buildUpSummary.test.ts` checks all six classifications and empty/partial data paths. | The new summary test closes an aggregation gap. Analytics package coverage is 97.95% lines / 91.09% branches; remaining uncovered paths still need review before claiming complete requirement traceability. |
| KITE-08, MKT-05 | `extension/test/market/kiteWebSocketManager.test.ts` covers reconnect, heartbeat/silence, subscription replay, timeout/retry exhaustion, offline/online transitions, malformed frames, and Blob frames. | `kiteWebSocketManager.ts` is 83.08% lines / 78.91% branches. The browser WebSocket adapter remains outside this Node mock-based exercise; branches and real-browser integration are not proven by this run. |
| UI-01 | Shell source in `extension/src/sidepanel/App.tsx`, `sidepanel/main.tsx`, and `popup/main.tsx`. | These files have zero executable-line coverage. Component assembly, navigation, and entrypoint behavior are not demonstrated by this suite. |
| UI-02 | Selector sources in `extension/src/sidepanel/market/UniverseSection.tsx` and `OptionChainSection.tsx`. | Both have zero executable-line coverage. Unit coverage of underlying data helpers does not establish rendered picker, keyboard, or selection behavior. |
| UI-08 | Per-screen status rendering includes `extension/src/sidepanel/App.tsx`. | The shell has zero executable-line coverage, so the complete per-screen state matrix is not demonstrated here even where shared status logic has tests. |
| ACC-01..ACC-17 | 198 backend unit tests passed, including the added `SessionServiceTest`; see backend Surefire results. | Aggregate JaCoCo coverage cannot map tests to each ACC row. The 52 Docker-backed integration tests did not reach their assertions, so affected account flows remain unverified in this run. |
| ACC-10, ACC-11 | No completion evidence from this run. | Still unresolved under U-6 in the requirement analysis; resolve scope before treating absent tests as a test gap. |
| ADV-07, ADV-08 | No automated tests planned in `TEST_STRATEGY.md` for these rows. | ADV-07 remains scope-open; ADV-08 is deferred. Do not count these as omitted in-scope tests. |
| OPS/LEG review and CI rows | The matrix assigns some of these only RV/CI tests. | Runtime unit coverage does not measure restore drills, owner/legal approvals, release gates, or manifest-review completion. These require their designated review/CI evidence. |

Other prominent frontend holes are `extension/src/sidepanel/market/marketApi.tsx` (16.21% lines / 5.55% branches), `kiteSetupApi.tsx` (22.72% / 12.50%), and `extension/src/core/api/accountHandlers.ts` (32.07% / 17.85%). They are candidates for the next focused requirement-linked tests; coverage alone does not identify which branches represent unmet acceptance criteria.

## Changes and validation

- Added aggregation tests for `summarizeBuildUp` using the existing fixture set.
- Added four WebSocket manager tests; the timeout test exposed and fixed a reconnect bug where the connection timeout ignored the `RECONNECTING` state.
- Frontend focused additions: 13 tests passed; the full coverage run passed 669/669 tests.
- Frontend typecheck passed for all eight workspace TypeScript projects under supported Node 22.23.5. Targeted ESLint and formatting checks passed for changed frontend files.
- Backend `spotless:check` passed. Backend unit suite passed 198/198; full `verify` remains blocked only at the Docker-backed Testcontainers stage.
