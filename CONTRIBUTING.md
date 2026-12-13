# Contributing to Cutover

## Project Status

Thank you for your interest in **Cutover: The SaaS Migration Threat Game**!

> [!NOTE]
> **Maintenance & Contributions**:
> Cutover is an independent open-source project licensed under the [MIT License](LICENSE) and maintained on a best-effort basis without a formal commercial SLA.
> - **Issues & Pull Requests**: Bug reports, deck improvements, and pull requests are warmly welcome and reviewed as time permits.
> - **Custom Derivations**: You are freely encouraged to **fork** the repository, adapt the cards, and build upon the architecture for your own teams and workshops.

---

## Code of Conduct

We are committed to providing a welcoming, inclusive, and harassment-free environment for everyone. Please be respectful and constructive in all discussions, issues, and pull requests, and follow our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Development Setup

The project is intentionally built with standard Python and lightweight vanilla web technologies (no heavy npm build chains, bundlers, or external framework dependencies required).

### Prerequisites
- Python 3.14 or newer
- Node.js 24+ (optional, for running frontend Vitest unit tests via `npm test` / `make test-js` and Playwright E2E tests)
- `make` (optional, for convenience)
- Docker or Podman (optional, for containerized testing)

### Local Quickstart
```bash
# 1. Clone the repository
git clone https://github.com/Stude/Cutover.git
cd Cutover

# 2. (Optional) Create and activate a virtual environment
python3 -m venv .venv
source .venv/bin/activate

# 3. Install runtime and testing dependencies
pip install -r requirements.txt
pip install -r requirements-dev.txt

# 4. Start the local server
make run
# or: ./scripts/run_local.sh
```

Navigate to [http://localhost:8080](http://localhost:8080) to interact with the application.

---

## Development Workflow & Makefile Commands

A unified `Makefile` is available to streamline common tasks:

| Command | Action |
|---|---|
| `make run` / `make run-https` | Starts the application server locally over HTTP or self-signed HTTPS on port 8080. |
| `make test` | Runs the automated unit and integration test suite. |
| `make test-e2e` | Runs headless Playwright E2E tests across Chromium, Safari (WebKit), and Firefox (requires one-time `npx playwright install`). |
| `make test-e2e-headed` | Runs Playwright E2E tests visibly in a live browser window (override: `E2E_BROWSER`, `E2E_SLOW_MO`). |
| `make coverage` | Generates Cobertura XML and LCOV test coverage reports. |
| `make lint` | Checks Python syntax and formatting with flake8 and JavaScript with ESLint. |
| `make security` | Runs Bandit SAST, Checkov, and Trivy IaC/config security checks. |
| `make pre-commit` | Runs all configured git pre-commit hooks across files. |
| `make validate` | Validates deck schema, category balance, presets, and localized fields. |
| `make build-cards` | Regenerates `app/data/cards.json` from `cards.csv`. |
| `make clean` | Cleans up bytecode, caches, and ephemeral test sessions. |
| `make docker-build` | Builds the production multi-stage container image. |
| `make docker-run` | Runs the container locally on port 8080. |

---

## Proposing Threat Cards

Cards are maintained canonically in `cards.csv` and compiled into `app/data/cards.json`:

1. **Card Format**: Each card requires:
   - Unique ID (1–108+).
   - Category (one of the 10 core SaaS migration domains).
   - Localized Titles & Descriptions for the active `SUPPORTED_LANGUAGES` (default `en` and `fi`; Latin `la` is also maintained as a test/reference language for UI, auxiliary data, and the OWASP LLM Top 10 preset).
   - Vector illustration prompt.
2. **Schema & Balance Verification**:
   Always run:
   ```bash
   make validate
   ```
   This ensures that no categories are starved, all required localized texts exist, and JSON schemas match.

---

## Submitting Pull Requests

1. **Branch Naming**: Use descriptive branch names like `feature/new-timer-presets` or `fix/badge-overlap`.
2. **Tests**: Ensure all existing and new tests pass:
   ```bash
   make test
   make validate
   ```
3. **Commit Messages**: Write clear, concise commit messages following standard conventions:
   - `feat: add facilitator name to markdown exports`
   - `fix: retain focus in sticky note input after submission`
   - `docs: update deployment instructions for Cloud Run`
4. **Pull Request**: Open a PR with a description of the change, workshop benefits, and any UI screenshots if applicable.
