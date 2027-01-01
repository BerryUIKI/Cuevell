# Desktop offline integration review

Use this walkthrough for the combined development changes. Release evidence is governed separately by [the release gate](RELEASE_ACCEPTANCE_GATE.md).

## Reproduce

Use a disposable checkout based on 3b6878b. Apply the changes in order from the following PR heads. For each head run `git diff 3b6878b HEAD_SHA | git apply --3way`. Verify the index with `git write-tree` before running the tests.

| PR | Head | Check |
| --- | --- | --- |
| #286 | 19e6a7c7f | Home launches Chat, Canvas and Agent. Native stays on the rail. |
| #287 | 8f3d2c83b | An unsent task brief survives route changes within one window. |
| #288 | 3551b9cb7 | Open Models from the rail. Filter Settings, clear and retry. |
| #289 | 1144203a1 | Preview three presets and open an unsent Chat draft. Explicitly choose one image destination. |
| #290 | ebfff3b66 | Review theme and language before restore. Reject grants and credentials. |
| #291 | a648a005c | Review download metadata and choose a compatible provider explicitly. |
| #292 | d576afd7c | Reject mismatched, expired and reused plans. Keep cloud proposal execution blocked. |
| #293 | 6f222c68d | Verify concurrent reservations, held balances and repeat settlement using fixtures. |
| #294 | 98f6e1ffa | Check mixed path separators and platform-dependent persistence. |

The combined tree is `6b63f9b35d02af24448d3d888b99e6c678491168`. Use the repository dependencies. In frontend run `pnpm typecheck`, `pnpm exec vitest run` and `pnpm build`. In backend run `python -m pytest -q` from an isolated environment. For browser review use a local static preview of the frontend build on 127.0.0.1 port 4186. Run `python scripts/desktop_offline_review.py --captures .cache/acceptance` from the root with Playwright and Chrome installed. The script simulates HTTP 503 for backend requests and blocks external HTTP destinations.

## Local results and boundaries

The macOS review passed 441 frontend cases and 645 backend cases with 13 backend skips. TypeScript and Vite production build passed with a bundle size warning. Chrome completed the draft, navigation, search and attribution flow at 1360 px light and 960 px dark. POSIX exercises a test-only opaque store for persistence lifecycle cases. Real Windows DPAPI remains a separate test.

D01–D06 still need packaged Windows journeys, real generated media, persistence and versioned resource checks. D07 requires verified provider access and optional NVIDIA hardware. D08–D09 require a resumable task runner, scoped memory, separate action permissions, verified planning rates and reconciliation against trusted gateway receipts. The journal is isolated from paid dispatch. No real charges, user credentials or hardware installation were used for this review.
