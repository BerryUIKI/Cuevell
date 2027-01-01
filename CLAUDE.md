# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

Cuevell (repository/package/runtime identifiers still say `berry` / `ai-workflow` / `Berry AI Studio`) is an AI-native desktop creative workspace: React/TypeScript + Vite + Tailwind + Zustand frontend, FastAPI/Python backend, and a Rust desktop shell/launcher. Chat, Native, Canvas and Agent (internally still route id `work`, `components/work/WorkView.tsx`) are peer modes; Home's primary entries are Chat, Canvas and Agent. User-visible text says **Agent**; internal identifiers (`work`, `WorkView`, `useAgentStore`) are kept for link/code stability.

Read before implementing: `AGENTS.md`, `BRANCHING_STRATEGY.md`, `docs/PRODUCT_VISION.md`, `docs/PRD.md` (D01–D09 acceptance), `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`. Topic docs live in `docs/`: `GLOBAL_AGENTS.md`, `AGENT_BUDGET.md`, `MODEL_GATEWAY.md`, `COWBOT_ACCOUNT_CONTRACT.md`, `SERVICE_BOUNDARIES.md`, `LOCAL_WORKSPACE_ARCHITECTURE.md`, `LOCAL_WORKSPACE_API.md`, `RELEASE_ACCEPTANCE_GATE.md`. Product design source is the sibling repo `../Cuevell-Brand-Identity` (`design-system/`).

## Commands

Frontend commands run through the pnpm workspace root (`pnpm-workspace.yaml` → `frontend/`); CI uses Node 24 + pnpm 9 and `pnpm-lock.yaml` at the root.

```bash
pnpm install
pnpm dev:web          # Vite dev server on :5173, proxies /api, /health, /ws to 127.0.0.1:8000
pnpm typecheck        # tsc --noEmit
pnpm lint             # eslint src
pnpm test             # vitest run (all 78 files)
pnpm build            # tsc && vite build (main + startup entries)
pnpm tauri build      # native desktop window (Windows target)
pnpm --filter ai-workflow-frontend exec vitest run src/tests/theme.test.ts   # single test file
```

Backend (Python 3.10–3.12; CI uses 3.12; a `backend/.venv` exists locally):

```bash
cd backend && python -m pip install -r requirements.txt
cd backend && uvicorn app.main:app --reload --port 8000
cd backend && python -m pytest -q                    # full suite (655 passed, 13 skipped on 2027-01-02)
cd backend && python -m pytest tests/test_dag_cache.py -q -k cycle   # single test / filter
```

Rust crates (Windows-targeted, but tests run on other OSes in CI):

```bash
cd launcher && cargo build --release && cargo test
cargo test --manifest-path desktop-runtime/Cargo.toml --locked
cargo test --manifest-path frontend/src-tauri/Cargo.toml --locked --features custom-protocol
```

Other checks:

```bash
node --test scripts/tests/release-evidence-source.test.cjs   # release-evidence source boundary
python scripts/desktop_offline_review.py --captures .cache/acceptance   # Playwright+Chrome, serves build on 127.0.0.1:4186, simulates backend 503
powershell -ExecutionPolicy Bypass -File scripts\package-windows-release.ps1   # self-contained Windows release
```

## Architecture

**Process layout.** A Rust launcher (`launcher/`, binary `berry`) and the Tauri desktop shell (`frontend/src-tauri/`) both supervise the FastAPI backend through the shared `desktop-runtime/` crate (`berry-runtime`: spawn, readiness probe, ownership-aware shutdown). The backend is the authority for projects, assets, models, execution, secrets and managed-engine installation; Rust must not duplicate engine/model logic. Frontend is a hash-routed SPA (`frontend/src/router/`) rendered by `App.tsx`; packaged builds serve `frontend/dist/index.html` from the backend with the session token injected.

**Backend (`backend/app/`).**
- `main.py` composes routers and services; routers live in `api/` (`creative.py`, `custom_providers.py`, `cowbot_account.py`, `agent_workspace.py`, `agent_tasks.py`, `workspace.py`, all under `/api/v1/...`). Service factories read app-owned dependencies at request time (see `docs/SERVICE_BOUNDARIES.md`).
- `core/`: `dag.py` + `cache.py` (DAG resolution, deterministic content hashing), `workflow_service.py` / `workflow_spec.py` / `workflow_runs.py` (durable DAG execution), `creative_tasks.py` + `creation_services.py` + `task_control.py` (durable task store, admission scheduler, cancellation), `asset_service.py` (verified uploads, content-addressed files), `engine_service.py` + `runtime/engine_manager.py` (engine connections), `agent_service.py` (rule-based chat/proposals), `cowbot_catalog.py` / `cowbot_session.py` / `provider_broker.py` (CowBot account + model catalog, BYOK providers), `llm_client.py`, `media_validator.py`, `workers.py` (`run_blocking`, `mutate_process` for off-loop work).
- `runners/`: `api_runner.py` (cloud BYOK), `comfy_runner.py`, `webui_runner.py`, `creative_runner.py`, `adapter_executor.py`, `custom_worker.py`, `macro_compiler.py`, `mask_converter.py`, `volcengine_runner.py`.
- `nodes/`: declarative high-level node definitions (`registry.py`, `builtin.py`) conforming to the 5-type port contract.
- `runtime/`: `supervisor.py`, `webui_supervisor.py`, `llama_server/` (embedded `llama-server` GGUF runtime, loopback `:8080`), `installer.py`, `engine_manager.py`, `credentials.py` (OS-protected store, DPAPI on Windows), `hardware.py`, `model_downloader.py`.
- `storage/`: `db.py` (SQLite `berry.db`, `PRAGMA user_version` migrations), `workspace_migrations.py` (additive schema v6: media_files, generations, workspace_assets, collections…), `asset_store.py` (content-addressed `assets/{hash[:2]}/{hash}{ext}`), `task_store.py`, `project_store.py`, `conversation_store.py`, `agent_budget.py` / `agent_receipts.py` (local-only spend reservation/settlement), `cowbot_session_store.py`, `model_store.py`.
- `schemas/`: Pydantic v2 models mirroring the strict TypeScript contracts in `frontend/src/types/`.

**Frontend (`frontend/src/`).** `App.tsx` owns the shell (Titlebar, `shell/NavRail`, `shell/AppHeader`, `shell/StatusBar`) and swaps views by route: `home/`, `chat/`, `native/`, `canvas/`, `work/` (Agent), `assets/` (Media/Assets/Library), `templates/`, `project/`, `settings/`, plus legacy `launcher`/`models`/`comfyui`/`webui` views. State is Zustand stores in `stores/`. API clients in `api/` use relative `/api/v1/...` paths; mutations go through `fetchWithSession` (`api/session.ts`) which attaches the per-launch `X-Session-Token`. UI strings must go through the locale catalog (`i18n/uiMessages.ts`, `i18n/useUiText.ts`); `i18n/translations.ts` defines 8 languages (only `en` verified). Theme tokens live in `styles/tokens.css` + `theme/theme.ts` (`localStorage` key `cuevell.theme`, `darkMode: 'class'`).

**Session/security boundary.** Every backend start generates an ephemeral token (`BERRY_SESSION_TOKEN` or random). Sensitive prefixes in `core/session.py` require it on non-GET (and some GETs); browser dev gets it from `GET /api/v1/auth/session`, packaged pages get `window.__BERRY_SESSION__` injected, native clients read `<data-dir>/session-token`. Origin validation only trusts the configured loopback origin plus localhost/tauri origins. The CowBot account session (`usc_...`) never leaves the backend.

**Data locations.** `BERRY_DATA_DIR` (default `~/.berry-ai`, Windows `%LOCALAPPDATA%/BerryAIStudio`) holds `berry.db`, assets, token file; `AI_WORKFLOW_ENGINE_DIR` isolates managed engines/models. Cloud providers are configured via `.env`/`backend` settings (see `.env.example`); keys stay device-side.

**Agent workspace (local, zero-paid by default).** `api/agent_workspace.py` serves saved memory notes at `/api/v1/agent/workspace/notes` (project-scoped, revisioned, `shared_with` for explicit cross-project sharing); `api/agent_tasks.py` serves revision-bound local tasks at `/api/v1/agent/workspace/tasks` (brief with pinned memory revisions, plan/approve/pause/takeover/stop, outputs). Budget reservations/settlement are local bookkeeping only; real paid dispatch remains disabled. CowBot billing is read-only reconciliation at `/api/v1/cowbot/account/...`.

## Coding rules specific to this repo

- **Execution invariants** (from `AGENTS.md`): ports are only `string | image | audio | video | json`; no raw ComfyUI tensor/latent details on the canvas; deterministic cache `NodeHash = Hash(NodeType + Params + UpstreamOutputHashes)` (see `core/cache.py::compute_semantic_node_hash`) — never bypass; managed engines install isolated (no global pip).
- **Frontend lint is stricter than default ESLint** (`frontend/eslint.config.js`): no literal JSX text or literal `title`/`placeholder`/`alt`/`aria-label`/`label`/`fallbackTitle` in `App.tsx` and `components/**/*.tsx` (route through `useUiText`); no JSX `style` attributes in components except the four documented geometry exceptions in `docs/SERVICE_BOUNDARIES.md` (`CanvasAgentPrompt`, `QuickAddMenu`, `WorkspaceFrameNode`, `InpaintModal`); `@typescript-eslint/no-explicit-any` is an error in production code.
- **Backend tests are isolated by `tests/conftest.py`**: it sets `BERRY_DATA_DIR` / `AI_WORKFLOW_ENGINE_DIR` under `.cache/backend-tests/<uuid>` and `BERRY_SESSION_TOKEN`, and auto-adds the token header to `TestClient`. Async handlers must not block the loop — use `run_blocking` / `mutate_process`.
- **Frontend tests**: Vitest, node environment by default; add `// @vitest-environment jsdom` for DOM/React tests; tests mock `../api/session`'s `fetchWithSession` and assert request bodies (see `src/tests/agentConsole.test.tsx`).
- **Git/workflow**: trunk-based (`BRANCHING_STRATEGY.md`) — short-lived branches off `main`, PRs to `main`, merge commits (never squash) to preserve small Conventional Commits. English for all repo-facing text. Do not commit secrets, weights, `.cache/`, `dist/`, runtimes. `release/*` and `hotfix/*` PRs require the evidence gate (`docs/RELEASE_ACCEPTANCE_GATE.md`); a merge never authorizes publication/tagging.
- **Honesty rules**: don't fabricate outputs or mark submitted jobs complete; uncertain paid status must not be auto-resubmitted; UI must not promise background execution while the desktop is closed; local-only/BYOK startup must make no CowBot account traffic. No real paid calls or live credentials in tests (mocks only).
