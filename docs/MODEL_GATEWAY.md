# Model Gateway and CowBot feasibility

Source review only. Local api-cowbot revision 8db9aba, docs/API.md sections on public models, images and user logs, and src/routes/v1.ts. Production parity, credentials, prices and live billing remain unverified. Configure the recommended api.cowbot.top service through provider settings.

| Check | Candidate contract | Required evidence before rollout |
| --- | --- | --- |
| Shared identity | Account session and GET /api/user/me | Validate Desktop sign-in, scopes, logout and revocation separately from model API keys. Never assume MCP OAuth grants inference or billing access. |
| Catalog | GET /api/public/models and GET /v1/models | Intersect pricing with account access. Validate model-specific inputs, discounts, units and version changes. |
| Planning and generation | POST /v1/chat/completions and POST /v1/images/generations | Verify bounded usage, real outputs, failure handling and persistence. Verify edits, masks and references separately before advertising support. |
| Reconciliation | x-request-id and GET /api/user/logs | Match actual billed amount, payer and request with least privilege. Test delayed records, lost responses and duplicates. |

Image pricing uses distinct text input, image input, cached and output token rates per million. Plain token prices can be zero. Never infer a free image or a flat per-image cost. Account balance does not grant task authorization.

Start with read-only discovery, then an explicitly authorized small manual generation and settlement comparison. Do not assume inference idempotency, an enforceable per-task ceiling or an available quote API. If correlation or maximum cost cannot be guaranteed, keep autonomous spending blocked and request gateway support. Third-party and local adapters remain independent.

## Desktop catalog increment

backend/app/core/cowbot_catalog.py provides a backend-only, read-only comparison. The live public model endpoint returned 70 parseable rows during verification. Authenticated visibility and errors were tested with mock HTTP only. Supply the trusted provider origin from backend settings and a protected key. Never accept an arbitrary destination from a project. Fetch fresh for each comparison. Missing or incomplete prices remain unknown. Published base rates are for display only and cannot authorize spend. UI integration, account sign-in, effective rates and settlement are outstanding.
