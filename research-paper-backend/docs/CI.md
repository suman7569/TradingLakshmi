# Continuous Integration

Step 2.6 - 2026-11-29. Platform: **GitHub Actions** (the repository is on GitHub; TEST_STRATEGY 6
assumed it). D10 is not recorded anywhere in the docs, so this is a Technical assumption until
the owner confirms it. No job deploys anything.

## 1. Workflows (`.github/workflows/`, identical on both branches)

| Workflow          | Runs on                                                        | Jobs (order)                                                                                                                                                                                 | Local equivalent                                                           |
| ----------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `frontend.yml`    | push / PR: fast; schedule 01:30 UTC + manual: full; `frontend` | **check**: install -> format -> lint -> typecheck -> `pnpm test:fast`; **build**; **audit**; **e2e**: `@fast` smoke on push/PR, all Playwright plus mock-Kite instruments on schedule/manual | `make fe-test-fast`, `make fe-test-full`, `make e2e-fast`, `make e2e-full` |
| `backend.yml`     | push / PR: fast; schedule 01:45 UTC + manual: full; `backend`  | Fast: `./mvnw -B -DskipITs verify`; full: migration check then `./mvnw -B verify` (unit, web slice, Testcontainers ITs); dependency-check                                                    | `make be-test-fast`, `make be-test-full`                                   |
| `secret-scan.yml` | push / PR to `frontend` or `backend`, manual                   | **gitleaks**: pinned 8.30.1 via `scripts/install-gitleaks.sh`; `gitleaks git --log-opts=HEAD` (this branch's history) + `gitleaks dir`                                                       | same commands                                                              |

Rules applied: every action pinned to a full commit SHA (with the tag in a comment, versions at
least two weeks old - W8); `permissions: contents: read`; one run per branch at a time
(`concurrency`, older runs cancelled); timeouts on every job; Ubuntu 24.04 runners.

| Action             | Version | Commit                                     | Tag date   |
| ------------------ | ------- | ------------------------------------------ | ---------- |
| actions/checkout   | v7.0.1  | `3d3c42e5aac5ba805825da76410c181273ba90b1` | 2026-07-17 |
| actions/setup-node | v7.1.0  | `949feb2413d6458794dcd2491c4babbbce0c15c1` | 2026-10-07 |
| actions/setup-java | v6.3.0  | `d1374f8ac74474200d16ef8ecee22c7ae7a51880` | 2026-11-13 |
| actions/cache      | v6.1.0  | `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` | 2026-06-23 |

To update an action: pick a tag at least two weeks old, take its commit
(`git ls-remote --tags https://github.com/actions/<name>.git`), replace SHA and comment in all
three files, record it here.

## 2. Caches and secrets

| Cache                               | Key                                                | Where                  |
| ----------------------------------- | -------------------------------------------------- | ---------------------- |
| pnpm store                          | `pnpm-lock.yaml` hash                              | frontend check + build |
| Maven repository                    | `backend/pom.xml` hash (setup-java `cache: maven`) | backend jobs           |
| Maven wrapper distribution          | `maven-wrapper.properties` hash                    | backend jobs           |
| dependency-check vulnerability data | new key per run, restored from the latest          | dependency-check job   |

| Secret        | Needed by        | Notes                                                                                                                                                                                                          |
| ------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NVD_API_KEY` | dependency-check | Free key from nvd.nist.gov (Settings -> Secrets and variables -> Actions). Without it the NVD download is heavily rate-limited and the first run can take hours. Read from the environment only; never echoed. |

No other secrets: CI never calls Kite, Gemini or any real service (CLAUDE.md).

## 3. Docker requirement (Testcontainers)

`./mvnw verify` runs the `*IT` tests against `mysql:8.4.11` in Testcontainers, which needs a
running Docker daemon. GitHub-hosted Ubuntu runners provide one (the job prints
`docker info` first so a missing daemon fails clearly). Self-hosted runners must have Docker
installed and the runner user must be allowed to use it. Never "fix" a missing daemon with
`-DskipITs` in CI - that silently drops the database tests (`-DskipITs` is for local machines
without Docker only, LOCAL_SETUP 6).

## 4. Vulnerability gates and the suppression process

**Gate:** high or critical findings fail the build.

- JS: `scripts/audit-js.mjs` runs `pnpm audit --json` (npm advisory database, the same data as
  `npm audit`) over the lockfile and fails on unsuppressed high/critical entries. It deliberately
  does **not** use `pnpm audit --ignore`: that flag permanently writes the id into
  `pnpm-workspace.yaml` (`auditConfig.ignoreGhsas`) - a silent, non-expiring suppression (seen in
  Step 2.6). Never add `auditConfig` there. Current state: 1 moderate (minimatch via
  typescript-eslint, dev tooling only) - below the gate.
- Maven: OWASP dependency-check-maven 13.0.0, `failBuildOnCVSS=7` (CVSS 7.0+ = high/critical),
  runtime scope (test-scope libraries skipped), Java analyzers only.

**Suppression = a reviewed, expiring exception, never a silent ignore.** Steps:

1. Try first: upgrade the library (Boot BOM property or exact version), or remove it.
2. If it cannot be fixed now, write down: advisory id (GHSA / CVE), affected artifact, why it does
   not apply or what mitigates it, who approved it, approval date, expiry (max 90 days).
3. Add it:
   - JS: an entry in `audit-suppressions.json` (frontend branch) with all fields
     `id` (GHSA), `package`, `reason`, `approvedBy`, `approvedOn`, `expires`. The script refuses
     missing fields and **fails once `expires` has passed**.
   - Maven: a `<suppress until="YYYY-MM-DDZ">` in `backend/dependency-check-suppressions.xml`
     matching one artifact (`packageUrl`) and one `<cve>`, with the notes above. After `until`
     the finding reports again and fails the build.
4. The owner approves the change (it is a security decision); record it in
   DEVELOPMENT_PROGRESS decisions log.
5. On expiry: re-check; fix, or renew with a new review.

## 5. What runs where (repository split)

- Frontend branch pushes run `frontend.yml` + `secret-scan.yml`; backend branch pushes run
  `backend.yml` + `secret-scan.yml` (branch filters). Workflow files are shared so they stay identical.
- The account e2e (Step 3.8) runs on frontend pushes against the backend branch's current state,
  so a backend change can break a frontend run - the job log shows the backend log on failure.
- Not in CI yet (later steps per TEST_STRATEGY 6): the other Playwright e2e tests, coverage gates, OpenAPI lint /
  springdoc diff, jar-content scan, manifest-vs-permissions check. (The migration-edit check was
  added in Step 2.7.)
