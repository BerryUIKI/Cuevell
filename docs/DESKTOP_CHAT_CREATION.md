# Desktop Chat Creation · Phase 2 — architecture and delivery plan

> Historical snapshot. For current navigation, context and consent use the [Desktop interaction contract](DESKTOP_INFORMATION_ARCHITECTURE.md) and [PRD](PRD.md).

Date: 2026-12-31. Status: implementation plan, updated as work lands.
Scope: assignment *Desktop Phase 2 — Chat Creation*. Design reference:
`BerryUIKI/Cuevell-Brand-Identity` branch `design/native-generation`,
directory `design-system/chat/` (`chat.css`, `chat.js`, `viewer.js`, `light.png`,
`dark.png`, `compare.png`). The study README defines the intended behaviour:
Creations starts closed, desktop remembers an explicit toggle, narrow drawers
start closed, new chats start with Creations collapsed, and each thread owns its
draft and settings.

## 1. Inputs reviewed

| Source | State |
| --- | --- |
| `main` @ `f7006e1` | Phase 1 Desktop UI foundation merged (PR #270). Frontend typecheck clean, 69 files / 361 tests passing. |
| `docs/PRODUCT_VISION.md`, `PRD.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `PRODUCT_DISCOVERY.md` | Cuevell product authority (D01–D09): chat isolation, shared media, local-first data, explicit destinations. |
| `docs/CREATIVE_WORKSPACE.md`, `CREATIVE_TASK_API.md`, `MODEL_GATEWAY.md` | Thread/asset/generation contracts, durable task API (`/api/v1/creative/*`), truthful cancellation/interruption. |
| `docs/DESKTOP_UI_FOUNDATION.md`, `docs/SERVICE_BOUNDARIES.md` | Phase 1 delivery: tokens, primitives, shell, routing, Home; lint/Tailwind/geometry boundaries. |
| `backend/app/main.py`, `backend/app/api/creative.py`, `backend/app/runners/creative_runner.py`, `backend/app/core/agent_service.py`, `backend/app/storage/conversation_store.py` | Existing documented HTTP interfaces available to a frontend adapter. |

### 1.1 Missing product-documentation dependencies (reported before proceeding)

1. **No conversation/thread API exists.** The backend exposes only the legacy
   project-linked Agent transcript (`GET /api/v1/agent/conversation`,
   `POST /api/v1/agent/chat`) and the durable creative task API
   (`POST /api/v1/creative/submit`, `GET /api/v1/creative/tasks/{id}`,
   `GET /api/v1/creative/tasks/{id}/events`, `POST /api/v1/tasks/{id}/cancel`).
   The PRD requires local-first chat content (`Create media, projects,
   templates, chats ... while signed out`), and the assignment forbids inventing
   production endpoints. Conversations, messages, drafts and composer settings
   are therefore persisted in a versioned local store (`localStorage`, key
   `cuevell.chat.v1`) behind a persistence adapter. When a documented
   conversation API lands, the adapter is replaced without changing the UI
   contract. Results remain durable backend tasks and assets.
2. **No streaming text interface.** `POST /api/v1/agent/chat` returns one
   complete JSON reply; the only streaming contract is the creative task SSE
   (`/api/v1/creative/tasks/{id}/events`). Execution progress therefore streams
   from that documented SSE (task states and result cards appear per task). No
   token-by-token assistant stream is simulated.
3. **No multi-reference input, no cost or duration estimate contract.**
   `CreativeActionRequest` accepts a single `input_image_id` and
   `mask_image_id`; no endpoint returns a price or duration estimate for a
   planned batch. The composer manages one explicit reference per request (the
   documented capability) and the plan review states that estimates are
   unavailable instead of inventing numbers.
4. **Aspect ratios are limited to the documented backend map.**
   `backend/app/runners/macro_compiler.py::ASPECT_RATIO_DIMENSIONS` resolves
   `1:1`, `16:9`, `9:16`, `4:3`, `3:4`; `3:2` (used by the prototype and the
   Home select) silently falls back inside the runner. Chat offers only the
   documented ratios and surfaces a visible notice when a Home draft carried an
   unsupported ratio. Adding `3:2` belongs in the backend contract.
5. **`Cuevell-Backend` (private catalog service) is catalog-only.** Its
   integration handoff covers delegated catalog reads, not chat, media or
   generation relay. No contract from that repository is consumed here.
6. **No design files beyond the Chat interaction study.** Its sample artwork
   (`coast.png`) and keyword "lighting" rules are illustrative; Chat uses real
   generated assets and honest empty/error states.

## 2. Audit of the current Chat and generation surfaces

### 2.1 What exists on `main` @ `f7006e1`

- `components/chat/ChatView.tsx` is the Phase 1 host: a contextual sidebar of
  tabs, a single `useAgentStore` conversation keyed by tab, a textarea wired to
  `POST /api/v1/agent/chat`, and no generation, references or Creations panel.
  It is marked as temporary (`ui_route_chat_phase`).
- `components/home/HomeComposer.tsx` opens a tab `chat:<ms>` and dispatches
  `cuevell:chat-draft`; ChatView listens and sends the prompt to the Agent.
- `stores/useCreativeStore.ts` (`executeCreativeAction`) submits
  `POST /api/v1/creative/submit`, observes `observeCreativeTask`, cancels via
  `POST /api/v1/tasks/{id}/cancel`, and always creates/updates a Canvas
  placeholder card. Calling it from Chat would silently place results on the
  Canvas, violating “Do not automatically post results to Canvas”.
- `api/creativeTasks.ts` already implements the durable observation client:
  SSE with fallback to `GET /api/v1/creative/tasks/{id}` polling, never
  resubmitting after an outage.
- `api/workspace.ts` provides `uploadReference` (`POST /api/v1/creative/upload`),
  `assetContentUrl` (`GET /api/v1/assets/{id}/content`) and
  `listWorkspaceAssets`.
- `stores/useCreationSetupStore.ts` holds `/api/v1/cloud/providers` and
  `/api/v1/models`; `useEngineStore` holds local engine instances. Together
  they are the real capability sources (`capabilities`, `action_models`,
  `localModelAvailable`).
- The shell (`AppHeader`, `NavRail`, `ContextualSidebar`, `StatusBar`), hash
  router, tabs, UI primitives and tokens are in place. `Modal` provides focus
  trap/Escape/stacking; `ContextualSidebar` is 230px with an overlay drawer
  mode.

### 2.2 Gaps relative to the Phase 2 assignment

| Assignment requirement | Current state |
| --- | --- |
| Independent conversations, history, create/rename/delete, search, restoration | One Agent transcript per tab; no local persistence, search, rename or delete |
| Home composer handoff | Emits `cuevell:chat-draft` into the Agent chat, not a conversation generation |
| Message experience (Markdown, streaming/execution, attachments, result cards, retry/copy/download/reuse, interrupted/error states) | Plain text messages, no results, no actions, no states |
| Creative composer (multiline, attach/drag-drop, capability-based model select, explicit references, progress, cancel) | Text and send only, in a fixed 706px form |
| Creations panel (closed by default, remembered desktop toggle, current conversation only, never auto-opened) | Absent |
| Context boundaries (isolation, explicit cross-conversation media references, no Canvas posting) | Agent transcript per tab only; no media references |
| Integration through documented interfaces | Direct Agent call; canvas-coupled generation store |

## 3. Design

### 3.1 Modules

```text
frontend/src/chat/
  types.ts                Domain types, storage keys, documented ratio set
  persistence.ts          Versioned localStorage adapter for conversations
  capabilities.ts         Selectable models derived from real providers/engines
  references.ts           Result → reference and asset mapping helpers
  summary.ts              Pure job → status/notice/assistant Markdown derivation
frontend/src/api/
  chatGeneration.ts       Documented backend adapter: submit, observe, cancel, upload
frontend/src/stores/
  useChatStore.ts         Conversations, active id, drafts/settings/refs, jobs
  useCreationsPreference.ts  Desktop Creations visibility (`cuevell.creations`)
frontend/src/components/chat/
  ChatView.tsx            Orchestrates sidebar, top bar, feed, composer, creations
  ChatSidebar.tsx         New chat, search, conversation list, rename/delete dialogs
  ChatFeed.tsx            Thread, empty state, user/assistant turns
  ChatMessage.tsx         User bubble, assistant turn, action row
  GenerationBatch.tsx     Result grid, progress skeletons, stage/cancel status
  Markdown.tsx            Safe dependency-free Markdown renderer (React nodes)
  ChatComposer.tsx        Multiline input, refs, model/ratio/count, send/cancel
  ReferencePicker.tsx     Upload + current-chat creations + recent workspace media
  CreationsPanel.tsx      Current conversation results, selected detail, reuse
  PlanReviewDialog.tsx    Remote/batch disclosure before dispatch
```

### 3.2 Conversation model and persistence

- `ChatConversation { id, title, createdAt, updatedAt, messages, draft,
  settings{model, ratio, count}, reference }`.
- `ChatMessage { id, role: 'user'|'assistant', content, createdAt, references?,
  job? }`. Only assistant messages that represent a generation carry `job`.
- `ChatJob { status, stage, tasks[], request, error?, notice? }` with task
  state mapped 1:1 from the `TaskStatus` values returned by the backend SSE.
- `GenerationRequestSnapshot` captures the resolved request (prompt, action,
  connection, model, model label/source, ratio, count, explicit reference,
  remote flag, upload disclosure) for display, retry and provenance.
- Persistence key `cuevell.chat.v1`. On load the adapter validates the shape
  and drops malformed records. Ephemeral state (in-flight uploads, notices,
  focus requests) is not persisted.
- Each conversation owns its draft, composer settings and reference, so
  switching threads restores exactly that thread's composer state.

### 3.3 Generation lifecycle (documented endpoints only)

1. **Resolve capability.** `buildChatModelOptions` lists configured cloud
   providers that advertise `txt2img`/`img2img` (`modelsForProvider`) and local
   engines reporting `running` with validated models (`localModelAvailable`).
   `Auto` resolves to the first available option at submit time. No option →
   honest unavailable state with a Settings link; nothing is submitted.
2. **Validate.** `img2img` requires an explicit reference; `txt2img` otherwise.
   Adding a second reference replaces the first with a visible notice (the
   backend accepts one `input_image_id`). Unsupported ratios are never sent.
3. **Plan review.** Cloud targets and batches (`2`/`4` images) open
   `PlanReviewDialog` with the prompt, target, model, ratio, count, reference
   and disclosure (provider `upload_disclosure`). Estimate status is
   “unavailable”; no price is invented. `Generate` dispatches; `Revise plan`
   returns to the composer.
4. **Dispatch.** For each image the adapter calls
   `POST /api/v1/creative/submit` (`CreativeActionRequest` with `action`,
   `prompt`, `model`, `connection_id`, `aspect_ratio` when applicable,
   `input_image_id` for a reference, plus custom-provider revisions). Tasks are
   observed with `observeCreativeTask` (SSE with status fallback). Results map
   to `ChatResult` from task outputs (`asset_id`, `image_url`, `video_url`,
   width/height, mime, cached flag).
5. **Progress and cancellation.** Task snapshots stream from SSE and update the
   turn live (queued → running → terminal; skeletons become result cards as each
   task finishes). Cancel calls `POST /api/v1/tasks/{id}/cancel`; the UI reports
   “Cancel requested” with the backend disclaimer until the task reaches a
   terminal status. A task that finishes before cancellation is confirmed is
   reported as completed with a notice.
6. **Failure and interruption.** HTTP errors carry status/detail (503 queue
   full, 409 conflict); network errors map to an explicit backend-unreachable
   message. On reload, pending jobs reconcile by reading the same task through
   `observeCreativeTask`. Tasks with no recorded id or an unreachable status
   become `interrupted`; nothing is resubmitted automatically. `Retry` is the
   only path that resubmits.
7. **Isolation.** Requests are built solely from the active conversation's
   prompt and explicit reference. No transcript from another conversation is
   sent. Generation never touches `useCanvasStore` or `useCreativeStore`; no
   result is placed on the Canvas automatically. Results remain durable backend
   tasks/assets and appear in Tasks, Media and Home like any other output.

### 3.4 Context boundaries

- Conversations are independent records; deleting one removes only its local
  messages, draft and reference (media assets stay in the workspace).
- A result becomes a reference only by an explicit user action (`Edit`,
  `Variation`, `Reference`, `Use as reference`,
  `Start a new chat with this image`) or an explicit pick from the reference
  picker (current chat creations or recent workspace media, including media
  from another conversation). A new chat with an image creates a fresh
  conversation containing only that reference and an empty transcript.
- Chat results are never posted to the Canvas or into another conversation.

### 3.5 UI alignment with the study

- Layout: 230px history sidebar (`--bg`, border-right) → center column (top bar
  48px; feed; 706px composer) → 282px Creations panel (`--panel`, border-left).
  Under 900px the history becomes an overlay drawer; under 1150px Creations
  becomes a right overlay drawer. Drawers start closed.
- Creations: closed by default; a desktop-width toggle persists
  `cuevell.creations`; narrow toggles never persist; nothing opens it
  automatically (including after generation).
- Messages: right-aligned user bubble (`--hover`, 20/4 radius, 82% max);
  assistant mark on the left with Markdown; result grid in two columns (single
  when one), 13px media radius, numbered badges, selected `--focus` outline; a
  data line in Geist Mono; a 13px ghost action row; user reference previews
  60px.
- Composer: 24px radius panel, 1px `--line`, `focus-within` focus border,
  reference chip, textarea (Enter submits, Shift+Enter newline, paste/drop
  images), attach button, Model / Ratio / Count selects, 36px send button.
- Density: at `max-height: 800px` the thread narrows to 590px and paddings and
  margins tighten, matching the study's compact media query.
- Light and dark themes use the Phase 1 tokens (`--bg`, `--panel`, `--text`,
  `--line`, `--hover`, `--focus`, `--secondary`); no new decorative elements.
- All display copy goes through the locale catalog (`ui_*` keys), keeping the
  ESLint restrictions satisfied.

## 4. Verification plan

- Store and domain tests: create/rename/delete/search, persistence round-trip,
  per-thread draft/settings isolation, Home auto-submit only for the active
  thread, batch dispatch, capability resolution, unsupported-ratio handling,
  reference replacement, cancellation, retry, failure mapping, interrupted
  reconciliation without resubmission, no Canvas store mutation.
- Component tests: Markdown safety/rendering; ChatView sidebar/search/dialogs,
  composer states, plan review, reference picker/upload/drop, Creations
  defaults/toggle/persistence/current-conversation isolation, narrow drawers,
  actions (copy/download/retry/edit/variation), Home handoff.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.
- Playwright screenshots (light/dark; 1440×1000, 1024×768, 820×700) against
  mocked documented APIs, stored under `.review-runtime/` and referenced in the
  PR. Live generation requires a configured provider key or a running local
  engine; this environment has neither, so transport is verified with mocked
  requests against the documented contracts.

## 5. Out of scope (unchanged)

Native redesign, Canvas redesign, Work/Global Agent, account backend changes,
paid inference or billing changes, backend contract changes (backend files are
not modified; missing contracts are listed in §1.1).

## 6. Delivery status

Implemented on `feat/desktop-chat-creation` in small commits on top of `main`
(`f7006e1`, Desktop UI Foundation merged):

| Area | Deliverable |
| --- | --- |
| Chat model | `frontend/src/chat/`: `types.ts` (conversation, job, request snapshot, documented ratios/counts), `persistence.ts` (`cuevell.chat.v1`, versioned, validates every record and re-marks pending jobs for reconciliation), `capabilities.ts` (model options from configured providers and running local engines), `summary.ts` (job status, stage text, assistant Markdown, retry rule), `references.ts` (result/asset → reference, conversation creations), `download.ts`. |
| Adapter | `frontend/src/api/chatGeneration.ts` wraps only documented contracts: `POST /api/v1/creative/submit`, `observeCreativeTask` (SSE + status fallback, never resubmits), `POST /api/v1/tasks/{id}/cancel`, `POST /api/v1/creative/upload`. Builds `CreativeActionRequest` per image (`input_image_id` only for an explicit reference; custom-provider revisions when applicable). |
| State | `useChatStore`: conversations (create, rename, delete, active selection), per-thread draft/settings/reference, `pendingAutoSubmit` for the Home handoff, dispatch (one task per image with plan-review gate for cloud/batch), cancel with disclaimer, explicit `retryJob`, `reconcile` on load. Never touches `useCanvasStore` or `useCreativeStore`. `useCreationsPreference`: closed by default, persists only desktop-width toggles to `cuevell.creations`. |
| Chat workspace | `ChatView` orchestrates the 230px history sidebar (`ChatSidebar`: search by title/message text, rename and delete dialogs, New chat) → feed (`ChatFeed`, 704px thread) → 706px `ChatComposer` (multiline prompt, single reference chip, drag/drop/paste/upload, Model / Aspect ratio / Count selects, Enter to send) → optional 282px `CreationsPanel`. Under 900px history is an overlay drawer; under 1150px Creations is an overlay drawer; drawers start closed and narrow toggles are not persisted. |
| Messages & results | `ChatMessage` (user bubble, assistant mark + `Markdown` renderer built as React nodes – no raw HTML), `GenerationBatch` (skeletons while tasks run, numbered result tiles, honest per-image failures, selected outline), data line `model · N images · ratio`, actions Edit / Variation / Reference / Download / Copy / Retry, cancellation notice, interrupted text. Assistant text for terminal jobs comes from `assistantMarkdown`. |
| Plan review | `PlanReviewDialog` for remote or batch requests lists the resolved request, the provider's `upload_disclosure` verbatim, and states cost and duration estimates as unavailable (no quote contract). `Revise plan` sends nothing. |
| References | `ReferencePicker` (this chat's results, workspace media, upload; cross-conversation choices share only the image and show a note). `Edit image` / `Variation` / `Reference` / `Use as reference` / `Start a new chat with this image` set references explicitly; a second reference replaces the first with a visible notice. |
| Home handoff | `HomeComposer` creates a conversation with the prompt, model, mapped ratio and first reference, opens a Chat tab and navigates; `ChatView` auto-submits it once (plan dialog for remote/batch, honest no-model notice, nothing on reload). Unsupported Home `3:2` maps to `1:1` with a translated notice. |
| Shared guards | `useCreationSetupStore.refresh` now rejects non-array provider/model payloads; `useTabStore.setTabTitle` keeps the tab title in sync with the conversation title. |
| Tests | New `chatStore.test.ts` (21 tests: conversations, persistence, capabilities, request building, dispatch, batch, queue-full, failure mapping, retry, partial batch, cancel, reconciliation, status derivation), `chatPieces.test.tsx` (15: Markdown safety/rendering, creations derivation, CreationsPanel, GenerationBatch, PlanReviewDialog, delivery preference), `chatView.test.tsx` (27: sidebar/search/rename/delete, drawers, Creations defaults/persistence/isolation, composer flow, no-model state, local single request, drag/drop upload, batch, plan revise, live cancel, failure + retry, Home handoff incl. model/ratio normalization, interrupted reload, result actions, reference picker/cross-conversation boundaries); `routeViews.test.tsx` ChatView tests updated to the new store-driven chat. Suite: 72 files / 424 tests passing; `tsc --noEmit`, `eslint src`, `vite build` clean. |
| Visual evidence | Playwright/Edge captures of the running worktree against mocked documented APIs (seeded conversation + 5 results, light/dark, 1440×1000, 1024×768, 820×700): `.review-runtime/chat-creation/chat-{desktop,medium,narrow}-{light,dark}.png`, `chat-creations-*.png`, `chat-plan-*.png`. Script: `.review-runtime/chat-shot.py`. Compared with `design-system/chat/light.png` and `dark.png`. |

### Known gaps / follow-ups

- Conversations live in local storage (`cuevell.chat.v1`) because the backend has
  no conversation/thread API yet; they are per device and per app origin.
- No streaming text reply exists in the backend contract; live progress is
  execution state from creative task snapshots only.
- One reference per request (`input_image_id`); multi-reference and a mask
  contract are not available.
- Cost and duration estimates are stated unavailable; no quote contract.
- Aspect ratios are limited to the documented `1:1`, `16:9`, `9:16`, `4:3`,
  `3:4`; Home's `3:2` is mapped to `1:1` with a notice.
- Live generation was not exercised against a real provider or local engine in
  this environment (neither is configured); transport is covered by tests and
  mocked-network screenshots against the documented contracts.
- The reference picker lists workspace media through the existing
  `listWorkspaceAssets(null)` call; when the selection is scoped to a project
  the picker still shows the whole workspace, and the note explains that only
  the chosen image is shared.
