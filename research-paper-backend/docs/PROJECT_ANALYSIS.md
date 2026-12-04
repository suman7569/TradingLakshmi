# Project Analysis

Actual state of the repository as found in Step 0.1 (2026-11-28).
This describes what EXISTS, not what is planned. Planned layout lives in CLAUDE.md.

## 1. Repository and branch layout

Repository: `sskumaraloha/research-paper` (GitHub).

The owner could not create a new GitHub repository, so this project lives in
two new branches of an existing repository. Both start with no history shared
with any other branch.

| Branch | Intended content (per owner) | Root commit |
|---|---|---|
| `frontend` | Chrome extension + TS packages (`extension/`, `packages/analytics/`, `packages/shared/`) | `3c91940` "Start new project: add CLAUDE.md rules" |
| `backend` | Spring Boot + MySQL service (`backend/`) | `7632ca3` "Start new project: add CLAUDE.md rules" |

Other branches in the same repository (`main`, `golang`, `webstoretrading`,
`store-management-system`, `maintainbyThe-UNS`, `claude/*`) belong to
UNRELATED earlier projects. They are not part of this product and must not be
merged into `frontend` or `backend`.

## 2. Files present (identical on both branches)

| File | State | Notes |
|---|---|---|
| `CLAUDE.md` | Committed (139 lines) | Permanent rules: product, A1-A5, W1-W11, B1-B6, F1-F7 |
| `docs/EXTERNAL_FACTS.md` | Not yet committed | Owner's PART C facts, 13 rows |
| `docs/PROJECT_ANALYSIS.md` | Not yet committed | This file (Step 0.1) |
| `docs/DEVELOPMENT_PROGRESS.md` | Not yet committed | Step 0.1 |
| `docs/DECISIONS.md` | Not yet committed | Step 0.1, ADR template only |

## 3. What does NOT exist yet

The repository is effectively empty. None of the following exist on either branch:

- `extension/` - no `package.json`, `manifest.json`, Vite config, React code.
- `packages/analytics/`, `packages/shared/` - no code.
- `backend/` - no `pom.xml`, Maven wrapper, Java sources, Flyway migrations.
- No `docker-compose.yml`, no MySQL config.
- No lockfiles, no dependencies, no tests, no CI configuration.
- No `.gitignore`, no `README.md`, no licence file.
- No `.env` files and no secrets of any kind.
- Docs referenced by CLAUDE.md but not yet created:
  `docs/PERMISSIONS_JUSTIFICATION.md`, `docs/COMPLIANCE_ANALYSIS.md`.

## 4. Build environment observed in this session (cloud container)

Recorded for reference only; the owner's machine may differ.

| Tool | Version found | Required by CLAUDE.md |
|---|---|---|
| Java | OpenJDK 21.0.13.1 | Java 21 LTS - matches |
| Maven | 3.9.11 (system) | Maven wrapper `mvnw` - not yet created |
| Node.js | v22.23.5 | Not specified in CLAUDE.md |
| npm | 10.9.9 | Not specified in CLAUDE.md |
| Docker | 29.9.3 | Needed for Testcontainers / docker-compose MySQL |
| MySQL client | Not installed | Not needed if MySQL runs in Docker |

## 5. Observations

1. The split into two branches differs from the single-repo layout in
   CLAUDE.md (`extension/`, `backend/`, `packages/` side by side). How the
   two branches share docs and progress is an unresolved decision (see
   DEVELOPMENT_PROGRESS.md).
2. The step roadmap ("the pack", Phases 0-14) has not been given to this
   session. Only these step numbers are known from other material:
   0.1, 4.2, 4.4, 5.3 and "Phase 4".
3. PART A (benchmark / competing product) has not been given to this session,
   but `docs/EXTERNAL_FACTS.md` refers to it.
