.PHONY: help venv install install-dev run run-https test test-py test-js test-e2e test-e2e-headed coverage lint security pre-commit validate build-cards clean docker-build docker-run tofu-init tofu-bootstrap tofu-plan tofu-apply

VENV_DIR ?= .venv
SYSTEM_PYTHON ?= python3
PYTHON ?= $(if $(wildcard $(VENV_DIR)/bin/python),$(VENV_DIR)/bin/python,$(SYSTEM_PYTHON))
FLAKE8 ?= $(if $(wildcard $(VENV_DIR)/bin/flake8),$(VENV_DIR)/bin/flake8,flake8)
BANDIT ?= $(if $(wildcard $(VENV_DIR)/bin/bandit),$(VENV_DIR)/bin/bandit,bandit)
PRE_COMMIT ?= $(if $(wildcard $(VENV_DIR)/bin/pre-commit),$(VENV_DIR)/bin/pre-commit,pre-commit)
TOFU ?= tofu
E2E_BROWSER ?= chromium
E2E_SLOW_MO ?= 250

help: ## Show this help message
	@echo "Cutover: The SaaS Migration Threat Game - Development Commands:"
	@echo ""
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z0-9_-]+:.*?## / {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)
	@echo ""

venv: ## Create local Python virtual environment (.venv)
	@test -x $(VENV_DIR)/bin/python || $(SYSTEM_PYTHON) -m venv $(VENV_DIR)

install: venv ## Create .venv if needed and install runtime dependencies
	$(VENV_DIR)/bin/python -m pip install --upgrade pip
	$(VENV_DIR)/bin/python -m pip install -r requirements.txt

install-dev: venv ## Create .venv if needed and install dev, lint, and security dependencies
	$(VENV_DIR)/bin/python -m pip install --upgrade pip
	$(VENV_DIR)/bin/python -m pip install -r requirements.txt
	$(VENV_DIR)/bin/python -m pip install -r requirements-dev.txt

run: ## Start local application server on port 8080
	./scripts/run_local.sh

run-https: ## Start local application server with auto-generated self-signed TLS / HTTPS
	./scripts/run_local.sh --https

test-py: ## Run Python unit and integration tests
	$(PYTHON) -B -m unittest discover -s tests

test-js: ## Run frontend unit tests in JSDOM via Vitest
	npm test

test: test-py test-js ## Run the full unit and integration test suite (Python + JS)

test-e2e: ## Run desktop Playwright E2E tests headless across Chromium, WebKit, and Firefox
	PYTHON=$(PYTHON) npx playwright test

test-e2e-headed: ## Run Playwright E2E tests visibly in a live browser window (override: E2E_BROWSER, E2E_SLOW_MO)
	PYTHON=$(PYTHON) E2E_SLOW_MO=$(E2E_SLOW_MO) npx playwright test --headed --project=$(E2E_BROWSER)

coverage: ## Run test suite and generate coverage reports (Python + JS V8 LCOV)
	$(PYTHON) -B -m coverage run --branch --source=app,scripts -m unittest discover -s tests
	$(PYTHON) -B -m coverage xml
	$(PYTHON) -B -m coverage report --include="app/*" --fail-under=95
	$(PYTHON) -B -m coverage report --fail-under=95
	npm run test:coverage

lint: ## Check Python code style with flake8 and JavaScript with ESLint
	$(FLAKE8) app tests scripts --max-line-length=120 --exclude=.venv,venv,__pycache__
	npm run lint:js

security: ## Run Bandit SAST, Checkov, and Trivy security analysis
	$(BANDIT) -r app scripts -ll
	checkov -d infra --framework terraform --quiet --compact
	trivy fs --scanners vuln,secret,misconfig --severity HIGH,CRITICAL --skip-dirs .venv,node_modules,data/certs,coverage,.scannerwork .

pre-commit: ## Run pre-commit hooks across all files
	$(PRE_COMMIT) run --all-files

validate: ## Validate deck schemas, presets, i18n keys/locales, and category balances (CSV & JSON)
	$(PYTHON) -B scripts/validate_deck.py cards.csv
	$(PYTHON) -B scripts/validate_deck.py app/data/cards.json
	$(PYTHON) -B scripts/validate_deck.py app/data/presets/owasp_top10.json
	$(PYTHON) -B scripts/validate_deck.py app/data/presets/owasp_llm_top10.json
	$(PYTHON) -B scripts/validate_deck.py app/data/presets/dora_resilience.json
	$(PYTHON) -B scripts/validate_deck.py app/data/presets/nis2_infrastructure.json
	$(PYTHON) -B scripts/validate_deck.py examples/custom_deck_template.json
	$(PYTHON) -B scripts/validate_deck.py examples/custom_deck_template.csv
	$(PYTHON) -B scripts/validate_i18n.py

build-cards: ## Compile app/data/cards.json from canonical cards.csv
	$(PYTHON) -B scripts/generate_cards_json.py

clean: ## Remove bytecode caches, ephemeral game sessions, and build artifacts
	find . -type d -name "__pycache__" -exec rm -rf {} + 2>/dev/null || true
	find . -type f -name "*.pyc" -delete 2>/dev/null || true
	rm -rf data/games/*.json coverage coverage.xml lcov.info .coverage .coverage.* .scannerwork playwright-report test-results sbom.cdx.json card_assets/preview.html card_assets/images/index.html 2>/dev/null || true

docker-build: ## Build the minimal multi-stage production Docker image
	docker build -t cutover:latest .

docker-run: ## Run Cutover container on port 8080 with hardened read-only root and dropped privileges
	docker run --rm -p 8080:8080 -e PORT=8080 --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --tmpfs /app/data:rw,noexec,nosuid,mode=1777,size=64m --security-opt=no-new-privileges:true --cap-drop=ALL cutover:latest

tofu-init: ## Initialize OpenTofu working directory (optional: STATE_BUCKET=my-bucket STATE_PREFIX=cutover/state)
	@if [ -n "$$STATE_BUCKET" ]; then \
		PREFIX="$${STATE_PREFIX:-cutover/state}"; \
		printf 'terraform {\n  backend "gcs" {\n    bucket = "%s"\n    prefix = "%s"\n  }\n}\n' "$$STATE_BUCKET" "$$PREFIX" > infra/backend_override.tf; \
		echo "Configured remote GCS state backend: gs://$$STATE_BUCKET/$$PREFIX (infra/backend_override.tf)"; \
		$(TOFU) -chdir=infra init -migrate-state; \
	else \
		$(TOFU) -chdir=infra init; \
	fi

tofu-bootstrap: ## Bootstrap foundational GCP infrastructure (APIs, Artifact Registry, GCS, IAM)
	@test -f infra/terraform.tfvars -o -n "$$GCP_PROJECT_ID" || (echo "Error: Set GCP_PROJECT_ID=my-project-id or create infra/terraform.tfvars" && exit 1)
	$(TOFU) -chdir=infra apply -var="bootstrap=true" $$(test -n "$$GCP_PROJECT_ID" && echo "-var=project_id=$$GCP_PROJECT_ID")

tofu-plan: ## Preview OpenTofu cloud infrastructure changes (uses terraform.tfvars or GCP_PROJECT_ID)
	@test -f infra/terraform.tfvars -o -n "$$GCP_PROJECT_ID" || (echo "Error: Set GCP_PROJECT_ID=my-project-id or create infra/terraform.tfvars" && exit 1)
	$(TOFU) -chdir=infra plan $$(test -n "$$GCP_PROJECT_ID" && echo "-var=project_id=$$GCP_PROJECT_ID") $$(test -n "$$CONTAINER_IMAGE" && echo "-var=container_image=$$CONTAINER_IMAGE -var=build_and_push_image=false")

tofu-apply: ## Deploy to Google Cloud Run via OpenTofu (uses terraform.tfvars or GCP_PROJECT_ID)
	@test -f infra/terraform.tfvars -o -n "$$GCP_PROJECT_ID" || (echo "Error: Set GCP_PROJECT_ID=my-project-id or create infra/terraform.tfvars" && exit 1)
	$(TOFU) -chdir=infra apply $$(test -n "$$GCP_PROJECT_ID" && echo "-var=project_id=$$GCP_PROJECT_ID") $$(test -n "$$CONTAINER_IMAGE" && echo "-var=container_image=$$CONTAINER_IMAGE -var=build_and_push_image=false")
