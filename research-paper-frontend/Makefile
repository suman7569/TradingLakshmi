# Task runner (Step 2.5). Identical on the frontend and backend branches.
# Layout: the frontend part (extension/, packages/) and the backend part (backend/) live on
# different branches. Use two side-by-side checkouts (docs/LOCAL_SETUP.md):
#   rp-frontend/  (branch frontend)      rp-backend/  (branch backend)
# Run make from either one; the other is found automatically, or set FE_DIR / BE_DIR.
# Windows: run from WSL2 or Git Bash (with make), or use the raw commands in docs/LOCAL_SETUP.md.

FE_DIR ?= $(firstword $(if $(wildcard extension/package.json),.) $(if $(wildcard ../rp-frontend/extension/package.json),../rp-frontend))
BE_DIR ?= $(firstword $(wildcard backend/pom.xml) $(wildcard ../rp-backend/backend/pom.xml))
BE     := $(patsubst %/pom.xml,%,$(BE_DIR))
COMPOSE = docker compose -f $(BE)/docker-compose.yml
MVNW    = cd $(BE) && ./mvnw -B
ITS_FLAG = $(if $(SKIP_ITS),-DskipITs,)

.DEFAULT_GOAL := help
.PHONY: help up down be-run be-test be-test-fast be-test-full fe-dev fe-build fe-test fe-test-fast fe-test-full e2e e2e-fast e2e-full e2e-account lint-all migrate check-fe check-be

help: ## List the targets
	@echo "Frontend dir: $(or $(FE_DIR),<not found - set FE_DIR>)"
	@echo "Backend dir:  $(or $(BE),<not found - set BE_DIR>)"
	@grep -E '^[a-z0-9-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-10s %s\n", $$1, $$2}'

check-fe:
	@test -n "$(FE_DIR)" || { echo "Frontend checkout not found. Set FE_DIR=<path to frontend checkout>."; exit 2; }
check-be:
	@test -n "$(BE)" || { echo "Backend checkout not found. Set BE_DIR=<path to backend checkout>/backend/pom.xml."; exit 2; }

up: check-be ## Start MySQL 8.4 + Mailpit (waits until healthy)
	$(COMPOSE) up -d --wait

down: check-be ## Stop the services (data kept; `make down V=1` also deletes the database volume)
	$(COMPOSE) down $(if $(V),-v,)

migrate: check-be ## Run Flyway on the local database (migrations + local dev seed)
	$(MVNW) flyway:migrate flyway:info

be-run: check-be ## Run the backend on http://localhost:8080 (profile local; needs `make up`)
	$(MVNW) spring-boot:run -Dspring-boot.run.profiles=local

be-test: check-be ## Backend build + tests (integration tests need Docker; SKIP_ITS=1 skips them)
	$(MVNW) verify $(ITS_FLAG)

be-test-fast: check-be ## Backend fast CI subset (unit + web slice; skip Testcontainers IT)
	cd $(BE) && ./mvnw -B -DskipITs verify

be-test-full: check-be ## Backend full/nightly suite (unit + web slice + Testcontainers IT)
	cd $(BE) && ./mvnw -B verify

fe-dev: check-fe ## Extension dev server with hot reload (load extension/dist-dev unpacked)
	cd $(FE_DIR) && pnpm --filter @ocl/extension dev

fe-build: check-fe ## Production build of the extension + bundle scan
	cd $(FE_DIR) && pnpm --filter @ocl/extension build && pnpm --filter @ocl/extension scan

fe-test: check-fe ## Frontend unit tests (Vitest)
	cd $(FE_DIR) && pnpm test

fe-test-fast: check-fe ## Frontend fast CI subset (excludes property/performance)
	cd $(FE_DIR) && pnpm test:fast

fe-test-full: check-fe ## Frontend full/nightly suite
	cd $(FE_DIR) && pnpm test:full

e2e: fe-build ## Build, then Playwright end-to-end tests against the built extension
	cd $(FE_DIR) && pnpm --filter @ocl/extension test:e2e

e2e-fast: fe-build ## Playwright fast smoke subset (@fast)
	cd $(FE_DIR) && pnpm --filter @ocl/extension test:e2e:fast

e2e-full: fe-build ## Playwright full/manual/nightly suite
	cd $(FE_DIR) && pnpm --filter @ocl/extension test:e2e:full

e2e-account: check-fe ## Account e2e against the running local backend (needs `make up` + `make be-run`)
	cd $(FE_DIR) && OCL_API_BASE_URL=http://localhost:8080 pnpm --filter @ocl/extension build && \
	  OCL_E2E_BACKEND=1 OCL_API_BASE_URL=http://localhost:8080 pnpm --filter @ocl/extension exec playwright test e2e/account.spec.ts --trace off

lint-all: check-fe check-be ## Format/lint/type checks: frontend (Prettier, ESLint, tsc) + backend (Spotless, Enforcer)
	cd $(FE_DIR) && pnpm run format:check && pnpm lint && pnpm typecheck
	$(MVNW) -q validate spotless:check
