# UI Review (Step 7.8)

## Result

No High-severity accessibility or contrast issue was found in the implemented
surfaces exercised below. This review used automated axe checks and keyboard
interaction tests in Vitest/jsdom; it was not a manual browser audit.

## axe coverage

`expectAxePass` ran 36 axe evaluations as part of the side-panel UI suite:

- Account: welcome, registration, verification notice, login, profile,
  password reset, and signed-in account management.
- Kite: all five wizard steps and key confirmation.
- Vault: unlock, retry wait, unlocked state, and wipe confirmation.
- Dashboard shell and all five tabs; selectors; market status; analytics and
  charts; live chain and order-handoff confirmation.
- Settings/About, onboarding steps, and popup.

All 36 evaluations reported zero axe violations. The design matrix describes
18 screen rows, but not all are separate implemented screens: AI, Alerts, and
Journal share the dashboard shell; order hand-off is represented by its
confirmation dialog; and no dedicated MFA screen was present to audit.
Accordingly, these results cover the rendered implementations and tested
states, not unimplemented or browser-hosted flows.

## Keyboard review

Automated keyboard-only coverage passed for dashboard tab navigation, modal
focus trapping at both ends, Escape close and focus restoration, and selector
search, result selection, favourites, and tab reachability of the expiry
control. The expiry control is a native `<select>`; jsdom does not model its
browser-native arrow-key selection behavior, so the test verifies keyboard
reachability while the separate selector test verifies expiry changes.

A full real-browser keyboard-only walkthrough was not recorded: the prepared
browser-recording handoff could not launch its required child agent. The
runtime plan therefore uses the documented HTTP-probe fallback and does not
claim end-to-end browser interaction coverage.

## Contrast

Checked WCAG AA normal-text contrast (4.5:1) for the theme text, muted, accent,
up, down, and warning tokens against the light/dark page, surface, ATM, and ITM
background tokens. The lowest observed ratios were:

| Theme | Foreground / background | Contrast |
|---|---|---:|
| Light | Accent `#1a5fd6` / ITM `#eef2f7` | 5.12:1 |
| Dark | Muted `#a3abb5` / ATM `#3a3416` | 5.38:1 |

The up/down tokens also exceeded 4.5:1 on the tested backgrounds. Direction is
communicated with signs/labels in addition to colour.

## Busy-market render profile

Vitest/jsdom React Profiler simulation: 21 rows, 100 quote batches, five quote
cells changed per batch.

| Metric | Result |
|---|---:|
| Table commits | 101 |
| Total `actualDuration` | 828.22 ms |
| Average per commit | 8.20 ms |
| p95 per commit | 8.98 ms |
| Maximum per commit | 223.75 ms |

The single-cell render-count test also confirmed that an untouched memoized
value cell did not render when a separate value cell changed. These are
development-mode jsdom measurements, not production-browser frame timings;
the maximum includes a likely host/runtime outlier and should not be treated as
a stable latency bound.

## Changes and validation

- Shared dialogs now trap Tab focus, close on Escape, and restore focus.
- Kite and vault confirmation triggers remain mounted while their dialogs are
  open, so focus restoration targets a live element.
- Side-panel UI tests: 13 files, 94 tests passed.
- Extension type-check and targeted ESLint: passed.
- Standalone validation: type-check, production build, and side-panel HTTP
  probe passed; the full test assertion reported 605/609 passing (4 failing).
  Three failures are in the architecture scan (an outdated vault-path
  expectation, a regex false-positive on `config.window.windowStr`, and the
  core settings `localStorage` access); the fourth is the instruments-worker
  import-closure test's Windows path handling. These failures are outside the
  accessibility checks and remain unresolved.
- Full standalone output is recorded in
  `extension/.tsupgrader/runtime-validation/standalone-result.json`.
