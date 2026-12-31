# Cuevell Coding Agent handoff

## First assignment · CowBot Desktop session lifecycle

Implement one backend issue for [Cuevell](https://github.com/BerryUIKI/Cuevell). The owner handles visual design. Leave branding, UI layout, application identifiers and data paths unchanged. No paid calls, key creation, generation, cloud sync or budget automation.

Read AGENTS.md, BRANCHING_STRATEGY.md, [Vision](PRODUCT_VISION.md), [PRD](PRD.md), [Architecture](ARCHITECTURE.md), [Roadmap](ROADMAP.md) and [Model Gateway](MODEL_GATEWAY.md). Verify that the checkout contains backend/app/core/cowbot_catalog.py and the Desktop PRD before editing. These changes originated on docs/desktop-creative-workspace. If main lacks them, use a separate worktree based on the prepared local branch for a dependent change. Never overwrite the owner's checkout. Target updated main after prerequisites land.

## Contract and boundaries

Consult api-cowbot/docs/API.md sections 3.1–3.3 in the sibling checkout. Verify against the service implementation before freezing error handling. The overview and login section differ on disabled accounts. Handle both a restricted profile and an HTTP rejection.

1. Use the existing authenticated local FastAPI boundary and async HTTP client. Obtain a trusted HTTPS origin from backend configuration. Reject redirects and caller-supplied destinations. Keep the local app session separate from the remote account.
2. Exchange username and password once via POST /api/user/login. Validate session, expires_in_ms and user using Pydantic v2. Never persist passwords. Keep the opaque remote session in the backend, using protected storage for restart or memory only if unavailable. Never return it to the frontend.
3. Validate restored sessions with GET /api/user/me using the desktop bearer session. Return only essential display fields and state. Treat uid as opaque. Distinguish offline, expired, restricted and signed-out. Do not confuse account quota with balance or spending consent.
4. POST /api/user/logout and clear local authority even on network failure. Report unconfirmed remote revocation. Prevent stale responses from restoring a logged-out or replaced account.
5. Keep local creation and third-party BYOK independent. Never pass account sessions to /v1/models. The existing catalog expects a separate inference key. Do not retrieve one automatically.

## Evidence for review

- Mock HTTP success, wrong credentials, restricted account, expiry, revocation, 429, timeout, malformed response, redirect and protected-store failure.
- Verify restart, offline logout and logout during a delayed profile request. Check secrets are absent from response bodies, validation errors, diagnostic logs and project files.
- Verify local-only and BYOK startup without CowBot credentials or account traffic. No live credentials in tests.
- Follow the [Windows baseline](TECHNICAL_AUDIT.md) for isolated tests. Run focused tests and the backend suite. Record commands, results, skipped checks and unresolved contract questions. Commit each verified increment with its tests.

## Separate follow-up assignments

After review, connect authenticated model visibility using a separately authorized key, then add read-only billing and request reconciliation. Require explicit approval for any paid smoke test. Do not begin these assignments in the session PR.
