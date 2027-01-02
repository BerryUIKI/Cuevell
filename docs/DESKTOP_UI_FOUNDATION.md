# Desktop UI Foundation · Phase 1 — architecture audit and implementation plan

> Historical snapshot. For current navigation, context and consent use the [Desktop interaction contract](DESKTOP_INFORMATION_ARCHITECTURE.md) and [PRD](PRD.md).

Date: 2026-12-31. Status: implementation plan, updated as work lands.
Scope: assignment *Desktop UI Foundation — Phase 1*. Design reference:
`BerryUIKI/Cuevell-Brand-Identity` branch `design/native-generation`
(`design-system/home/`, `design-system/chat/`, `design-system/native/`).

## 1. Inputs reviewed

| Source | State at audit |
| --- | --- |
| `main` @ `42bcbc2` | Current worktree base. Frontend typecheck clean, Vitest 63 files / 315 tests passing. |
| `docs/PRODUCT_VISION.md`, `PRD.md`, `ARCHITECTURE.md`, `ROADMAP.md` on `main` | Still the Berry-era image-release documents. |
| Local branch `docs/desktop-creative-workspace` @ `34bdf11` (12 commits ahead of `main`, not on the remote) | Carries the Cuevell product docs: renamed Vision/PRD/Architecture/Roadmap, plus `CREATIVE_WORKSPACE.md`, `PRODUCT_DISCOVERY.md`, `GLOBAL_AGENTS.md`, `AGENT_BUDGET.md`, `MODEL_GATEWAY.md`, `TECHNICAL_AUDIT.md`. |
| `Cuevell-Brand-Identity` @ `1f922fc` (`design/native-generation`) | `tokens.css`, brand tokens/typography rules, Home/Chat/Native interactive studies and their CSS. |

### 1.1 Missing product-documentation dependencies (reported before proceeding)

1. **Cuevell product docs are not on `main` or on any remote branch.** `main` describes
   "Berry AI Studio" (canvas-first, node ports, NVIDIA engines). The Cuevell vision, PRD
   (D01–D09), architecture, roadmap, creative-workspace contracts, Global Agents, budget and
   model-gateway specs exist only on the local, un-pushed `docs/desktop-creative-workspace`
   branch. They are the governing product docs for this assignment (Chat/Native/Canvas/Work,
   optional projects, local-first data, CowBot recommendation, BYOK). This work reads them
   from that local branch and does **not** copy or push them; merging that branch is a
   separate decision for the owner.
2. **No approved phase-1 spec for several shell destinations.** The prototypes cover Home
   fully and Chat/Native only as interaction studies (explicitly "final Chat and Native
   implementation" is out of scope). There is no approved design for Assets, Templates,
   Work, Projects beyond Home, or Settings. Those routes therefore host the existing
   functional views behind the new shell and are not redesigned.
3. **No source for "Discover" / editorial templates.** The Home prototype's Discover cards
   and composer `/` templates use illustrative copy. No backend template/preset registry
   exists (`docs/CREATIVE_WORKSPACE.md` describes the future template contract). Home
   shows Discover only when real template data exists, rather than shipping mock data.
4. **No image assets shipped in this repository for the prototype thumbnails.** The
   studies embed `works.png` / `coast.png`. Home uses real project and task history
   instead (see §4.4).
5. **Brand fonts** are available in the brand-identity repo (`studies/type-01/fonts/*.ttf`
   + OFL notices) and will be vendored with their licences.

## 2. Frontend architecture audit (as of `42bcbc2`)

### 2.1 Shape

- React 18 + Vite 6 + Tailwind CSS 3.4 (`darkMode: 'class'`), Zustand 5, `@xyflow/react`,
  `lucide-react` 0.474 — already aligned with the assignment's required stack.
- No router. `App.tsx` (564 lines) renders a fixed frameless `Titlebar`, a
  `GlobalNavRail` and a `ViewContainer` that swaps one of six keyed views
  (`launcher | canvas | models | comfyui | webui | settings`) driven by
  `useNavigationStore.activeView`. Views unmount when hidden; store state survives.
- `App.tsx` also owns ~20 modal/open-state flags and polling (`/health`, comfy status,
  runtime status, active tasks), plus Tauri close handling (`close_app` invoke, exit
  policy dialog) and the persistent right-hand `AgentPanel` sidebar.
- Tauri v2 shell (`frontend/src-tauri`) with custom titlebar window controls.

### 2.2 Styling and theming

- Visual language is the legacy slate/indigo "AI Studio" dark theme hardcoded into 46
  component files (~12,400 lines of JSX): `slate-950/900/800/700` surfaces,
  `indigo-500/600` accent, `purple`/`violet` gradients, `text-white` on surfaces.
  There is **no light theme** and no theme preference (`index.html` hardcodes
  `class="dark"`, `body` is `bg-slate-950`).
- Only a few tokens exist in `tailwind.config.js` (`canvas.*`) and `index.css`
  (scrollbar, Tauri drag rules). `index.css` uses Tailwind 3 `@tailwind` directives and
  the design tokens from `Cuevell-Brand-Identity/tokens.css` are not present.
- Legacy dialogs (`Dialog.tsx`) get only focus-trap behaviour; visual chrome (overlay,
  panel, radius) is supplied by each caller with `bg-slate-900 border-slate-800
  rounded-2xl`.
- ESLint forbids literal JSX text and literal accessible names in `App.tsx` and
  `components/**/*.tsx` (they must go through the locale catalog `ui("key")`) and literal
  `style` props in components (except 4 documented canvas-geometry files).

### 2.3 State, data and functional capabilities to preserve

- `useProjectStore` (init default project, create/open/rename/delete, autosave, conflict,
  `flushPendingSave`), `useCanvasStore` (nodes, edges, undo/redo, persistence hooks),
  `useCreativeStore` (canvas generation, upload, inpaint/upscale/video modals),
  `useEngineStore` / `useCreationSetupStore` / `useModelHubStore` / `useDownloadStore`
  (engine instances, model inventory, hub catalog download, polling),
  `useAgentStore` (Agent panel transcripts), `useSettingsStore` (exit policy, default
  landing view, language), `useNavigationStore` (view + rail collapse).
- Backend endpoints usable for real Home data today: `GET /api/v1/projects`,
  `GET /api/v1/tasks/history?project_id=` (also unfiltered: all projects),
  `GET /api/v1/assets` (+ `/content`), `GET /api/v1/tasks/active`,
  `GET /api/v1/health`. There is **no chat thread API** (the Agent conversation API is a
  separate single-conversation LLM chat) and no template/asset-library API yet.
- Existing tests depend on: `navigationStore` shape (`activeView`, `isRailCollapsed`,
  `viewHistory`), `ViewContainer` unmount behaviour, `Titlebar` props and ARIA labels
  (`nativeEndpoint.test.tsx`, `appVersion.test.tsx`), `projectCloseRecovery.test.tsx`
  renders the full `App`, `settingsStore` defaults (`defaultLandingView: 'canvas'`).

### 2.4 Gaps relative to the assignment

| Requirement | Current state |
| --- | --- |
| Design tokens and reusable components | Absent; ad-hoc utilities |
| Light / dark / system theme | Dark-only |
| Desktop shell (header, contextual sidebar, footer) | Slate titlebar + rail only; no status bar; sidebar only for Agent (right) |
| Collapsible global navigation | `GlobalNavRail` with unrelated items (Models, Engines, ComfyUI, WebUI) |
| Home | Absent (`launcher` is the engine hub) |
| Routes for Chat, Native, Canvas, Work, Assets, Settings | Six legacy view keys, no URL/hash routing |

## 3. Design reference extract (what the studies actually specify)

From `tokens.css`, `README.md` brand guidelines and `home.css`/`chat.css`/`native.css`.

### 3.1 Tokens

| Role | Light | Dark |
| --- | --- | --- |
| `--bg` (chrome) | `#FAFAFA` | `#111111` |
| `--panel` (content) | `#FFFFFF` | `#191919` |
| `--text` | `#141414` | `#FAFAFA` |
| `--secondary` | `#666666` | `#AAAAAA` |
| `--line` | `#DEDEDE` | `#333333` |
| `--focus` | `#0038FF` | `#86A3FF` |
| `--hover` | `#EFEFF1` | `#303033` |
| active nav tint | `#EAF0FF` | `#242E49` |
| brand | `#0038FF` electric blue, `#08086B` deep blue, `#111111` ink, `#FFFFFF` |

Contrast pairs checked by the brand `contrast.py`: 5.50–18.42:1.

### 3.2 Typography

- Display `Manrope` (weights 200–800; h1 = 730 weight, 34px, -0.05em tracking).
- Interface `Geist` (100–900). h2 21px/590/-0.035em; h3 17px; body 15px/23px.
- Data `"Geist Mono"` (13px/20px, 0.03em) for seeds, dimensions, counts, kbd chips.
- CJK fallback: `system-ui, "Microsoft YaHei", "PingFang SC"`.

### 3.3 Geometry, spacing, motion

- Rails: header 48px; footer 28px; left rail 64px; contextual sidebar 230px (Chat study).
- Corner radii: buttons/inputs 9–12px in study CSS; **assignment requires 12px for
  buttons and inputs, 20px for cards, 24px for dialogs** → tokens `--radius-control: 12px`,
  `--radius-card: 20px`, `--radius-dialog: 24px` (study `.mode`, `#composer`, `dialog`
  already use 20/24; nav icons 12px).
- Transitions 150ms (mode card hover), elsewhere 100–220ms; reduced-motion turns them off.
- Focus: 2px `--focus` outline offset 3px on interactive controls; active nav combines a
  tint background with the focus colour (not colour alone).
- Icon size 17px inline, 21px in rail; stroke 1.75 (Lucent set in `icons.js` = Lucide).

### 3.4 Shell (from Home/Chat/Native studies)

- **Header (fixed 48px)**: brand mark (27px, inverted in dark), home/tab strip
  (`Home` tab pinned; open workspace tabs with close ×; `+` new tab), spacer, right group
  `Search Ctrl K`, `Tasks` with count badge. The theme toggle sits in the footer in Home
  and in the header in native/chat (`System` / light / dark).
- **Left nav rail (64px, below header, above footer)**: icon buttons 42×42 (radius 12):
  Home, Chat, Native, Canvas, Work, divider, Media/Assets, Templates, Assets, Project
  (folder icon), spacer, Settings at the bottom. Active = tinted square + `--focus` icon.
- **Footer (28px)**: status dot + `Local workspace`, spacer, context note, theme switcher
  (Monitor/Sun/Moon + label) in Home.
- **Contextual sidebar (left, 230px, on `--bg` surface, border-right `--line`)**: appears
  for a mode to hold its own navigation; Chat shows `New chat` button + Conversations
  list; Native uses the right-side History panel + left Parameters panel (328px) inside
  the mode, not as global sidebar.
- **Composer** (`#composer`, 780px, radius 24, panel surface, 1px `--line`, elevation
  `0 10px 40px #0002`): refs row, textarea 16px, bottom row `+` attach, Model select,
  Aspect ratio select, hint `@ Reference   / Command`, send button (36×36 radius 12,
  `--text` bg / `--panel` fg, disabled opacity .45). Enter submits, Shift+Enter newline.

### 3.5 Home content

- Title `Home` + `Customize` action (opens a small dialog: Theme, Density, Discover).
- Three **mode cards** (Chat — "Create in conversation", Native — "Control every
  setting", Canvas — "Arrange and refine"): 3-col grid, 20px radius, 1px line, 42px icon
  tile (radius 12, hover bg), arrow-up-right; hover: bg `--bg`, border `--focus`, lift 2px.
- **Continue creating**: heading + type filter select (`All types`, Chat, Native, Canvas,
  Work, Project), view toggle grid/list, `View all →`. 4-col grid of cards: 16:10-ish art
  (aspect 1.76, radius 16), type icon + title + relative time; overflow `…` button on
  hover with Pin/Remove. List variant. Work cards carry a `◷ 3 / 5` badge.
- **Projects**: 3-col cards, 20/16px radius, thumbnail 54px (aspect 1.4, radius 9),
  name + "Project"; `+ New project`.
- **Discover** (from Cuevell): 3-col image cards with caption; hidden when empty.
- Empty recent state text: "No recent items".

### 3.6 Chat / Native specifics relevant to the shell

- Chat: tab shows active conversation; contextual sidebar with New chat + Conversations;
  right "Creations" inspector panel (282px, panel surface) toggled from the tab's top bar;
  narrow windows turn both into drawers (≤900px history, ≤1150px creations).
- Native: two in-mode panels — left Parameters (328px) collapsible, right History (228px)
  collapsible; top bar with Parameters toggle, Grid/Single/Compare segmented control,
  History toggle; tools row Preview/Reference/Restore settings; footer status.
- Both show the theme switcher (System/Light/Dark) in the header.

## 4. Implementation plan

Order of increments (each ends with tests + commit):

### 4.1 Tokens, fonts, Tailwind theme, and theme switching (`feat(theme)`)

- Vendor Manrope, Geist, Geist Mono (`woff2`/`ttf` + OFL notices) under
  `frontend/src/assets/fonts/`; `@font-face` in a new `src/styles/tokens.css` using
  relative URLs so Vite fingerprints them.
- Define semantic CSS custom properties on `:root` for light and
  `[data-theme="dark"]`/system-dark (`@media (prefers-color-scheme: dark)` when no
  explicit attribute) exactly per §3.1, plus radii/spacing/motion tokens and
  `color-scheme`.
- Expose them to Tailwind (`tailwind.config.js` `colors: { surface: {...}, text: {...},
  line, focus, hover, nav-active, accent..., status... }`, `borderRadius`, `fontFamily`,
  `transitionDuration`). Keep legacy slate/indigo palette unchanged for untouched views.
- `useThemeStore` persisted (`cuevell.theme`: `system | light | dark`, default `system`),
  applying `data-theme` to `<html>`: attribute only for explicit choices; system mode
  leaves the attribute off and follows `matchMedia('(prefers-color-scheme: dark)')`
  live. Remove `class="dark"` from `index.html`.
- Apply theme before first paint via a small inline bootstrap or store initializer in
  `main.tsx`.

### 4.2 Reusable primitives (`src/components/ui/*`)

12px-control / 20px-card / 24px-dialog radius via `rounded-control/card/dialog`:
`Button` (primary = `--text` on `--panel`, secondary/ghost/outline, icon-only, sizes),
`IconButton`, `Input`, `Select`, `TextArea`, `Card`, `Dialog` (new Cuevell-styled
`Modal` wrapper with overlay `#0005`, 24px radius, heading + close `×`, focus trap from
existing `Dialog`), `Kbd`, `Badge`, `Switch`, `Tabs/SegmentedControl`, `Tooltip` (title
based). All keyboard-operable (native elements or roving focus), focus-visible ring from
tokens. Existing `Dialog` remains for legacy modals; its tests stay green.

### 4.3 Desktop shell (`src/components/shell/*`)

- `DesktopShell`: grid rows `48px / 1fr / 28px`; header, body (nav rail + optional
  contextual sidebar + main), footer status bar. Tauri drag region on header/footer
  backgrounds; window controls only in desktop runtime.
- `AppHeader`: brand mark (inline SVG from brand repo `mark-primary.svg`/`mark-ink.svg`
  with dark-mode swap via CSS), tab strip (Home pin + open workspace tabs + `+` new tab
  dialog), Search button (opens command/search dialog: modes + projects + tasks, Ctrl K),
  Tasks button with real active-task count (opens Tasks dialog listing active/queued
  tasks from `/api/v1/tasks/active` and history link), theme-aware menus.
- `NavRail`: collapsible (persisted) 64px icon rail ↔ expanded 200px labelled list; items
  Home, Chat, Native, Canvas, Work, divider, Media, Templates, Assets, Project, Settings.
  Uses accessible `aria-current="page"`; keyboard order natural.
- `ContextualSidebar`: slot infrastructure (left, 230px, on `--bg`), collapsible and
  hidden when the active route provides none; drawer under 900px.
- `StatusBar`: dot + "Local workspace", right side contextual note + Theme switch
  (System/Light/Dark cycle) — the default theme follows the OS.

### 4.4 Routing (`src/router/*`)

- Lightweight hash router (no new dependency): routes `#/home`, `#/chat`, `#/native`,
  `#/canvas`, `#/work`, `#/media`, `#/templates`, `#/assets`, `#/project`, `#/settings`;
  unknown → `#/home`. Back/forward via `hashchange`. Tabs drive routes; each tab has a
  close action; Home always available.
- Map existing views into the new routes **without losing capability**:
  - `#/canvas` → existing Canvas workspace (FlowCanvas, CreationDock, FirstImageGuide,
    TaskHistory, NodePalette, impaint/upscale/video modals, titlebar canvas actions moved
    into a canvas toolbar within the view).
  - `#/chat` → Chat route with contextual sidebar; body hosts the existing
    `AgentPanel` conversation capability in the Chat layout (as the available real chat
    functionality) — marked as a phase-1 host, not a final Chat redesign.
  - `#/native` → Native route shell hosting the existing creation setup + generation
    capability (model/provider selection, prompt, aspect, generate) from the existing
    stores; parameters read/write real store values.
  - `#/work` → Gated placeholder route (Global Agent is out of scope): states that Work
    is not yet available, no mock data, links to docs.
  - `#/media`, `#/assets` → existing project assets from `GET /api/v1/assets` with
    content thumbnails; `#/templates` → empty-state (no registry yet).
  - `#/project` → existing `ProjectManagerModal` opened as a route view, plus project
    switching.
  - `#/settings` → existing `SettingsView` behind the shell.
  - Legacy `launcher | models | comfyui | webui` views stay reachable: Models and Engine
    Hub inside Settings sections and the Settings rail's "Engine hub" entry, so no
    existing capability is dropped; `/api/v1/...` unaffected.
- `useNavigationStore` keeps its existing fields; `activeView` becomes the route id for
  legacy views (`canvas`, `models`, `launcher`, `comfyui`, `webui`, `settings`) plus the
  new ones, with `setActiveView` mirroring the hash so existing callers
  (`CreationDock`, `InstanceCard`, `ModelHubView`) keep working. `ViewContainer` remains.

### 4.5 Home experience (`src/components/home/*`)

Real data only (`api/home.ts`):
- on mount and on focus: `GET /api/v1/projects`, `GET /api/v1/tasks/history` (all
  projects, degrades to per-project fetches if unfiltered listing is empty), `GET /api/v1/tasks/active`.
- **Mode cards** → `#/chat`, `#/native`, `#/canvas`.
- **Continue creating**: items = recent succeeded/cached tasks with an output image
  (thumbnail `/api/v1/assets/{id}/content` or `image_url`), plus open projects as
  `Project` entries; title = prompt excerpt/filename/project name; relative time via
  `i18n/format`; type filter (All types + only types that exist); grid/list toggle;
  `View all` expands; item click opens project/canvas (task result opens its project
  canvas); the `…` menu offers *Open project*/*Open in Canvas* plus local-only
  *Pin to top* / *Hide from recent* (stored in `localStorage`, non-destructive to data).
  Pinned first. No invented records: empty state "No recent items" links to Chat/Native.
- **Projects**: `GET /api/v1/projects` cards (thumbnail = newest asset of project else
  empty tile), open → `#/canvas` after `openProject`; `+ New project` → create dialog →
  creates via store and opens canvas. Works when backend offline (shows retry state).
- **Discover**: rendered only when templates exist (none today → hidden, as the study
  hides it via Customize).
- **Composer**: textarea (Enter submits, Shift+Enter newline), `+` attach images (local
  object URL previews; validation image only), Model select populated from real
  configured providers/models via `useCreationSetupStore` (Auto = first configured
  provider or local ready model; disabled note when none), Aspect ratio select, hint
  `@ Reference  / Command`, send enabled when text or refs. Submitting opens a new Chat
  route tab seeded with the brief + refs (uploads refs through the existing
  `POST /api/v1/creative/upload` when backend is available so they become assets) and
  sends the brief to the existing Agent conversation endpoint (`/api/v1/agent/...` via
  `useAgentStore`/AgentPanel) so it is a real conversation, not a mock. `@` in empty
  composer opens reference picker (recent assets/tasks; no invented lists); `/` opens
  commands (modes + open project + settings).
- **Customize dialog**: Theme (segmented System/Light/Dark), density (compact toggle),
  show/hide Discover and Projects sections (persisted in localStorage).

### 4.6 Legacy theme bridge

Instead of rewriting all 46 legacy components in one pass (risk to function and tests),
add a scoped CSS layer (`src/styles/legacy-theme.css`) that remaps the legacy
`slate/*` + `indigo/*` utilities **only within the app shell for the light theme** to
token-based equivalents using CSS variables:
- `--legacy-slate-950/900/800/700/600/500/400/300/200/100`, `--legacy-indigo-*`
  values swapped under light theme to light surfaces/text/accent; dark theme keeps the
  current dark values (so dark mode is pixel-identical for legacy views).
- Selectors generated with exact utility escaping (`.bg-slate-950`, `.text-slate-400`,
  modifiers `.hover\:bg-slate-800:hover`, opacity variants `.bg-slate-900\/60` via
  `color-mix`). Light theme: slate-950/900 → `--bg`/`--panel`, 800/700 → hover/border,
  100–300 → text, 400–500 → secondary; indigo-600/500 buttons → electric blue with white
  text for legible light-mode contrast; `text-white` on light surfaces remapped to
  `--text` inside the shell.
- Dialogs rendered in portals get `data-surface="app"` via the effective theme attribute
  on `<html>`.
- Canvas node internals keep dark artwork cards (legible on both).
- Where the bridge cannot be exact (gradients with purple), override individually in
  the component.

### 4.7 Tests and verification

- Vitest: theme store (system/light/dark, persistence, matchMedia follow), router
  (hash parsing, navigation, unknown → home, back/forward), Home (renders real projects
  and tasks, filter, grid/list, pin/hide, empty, error/offline states, composer
  submit disabled/enabled, customize dialog, keyboard: Ctrl K, Enter submit, aria), shell
  (rail collapse persisted, tabs, nav `aria-current`, footer theme cycle), legacy
  compatibility (existing App test still passes), a11y (focus visible class/role,
  dialog focus trap).
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`.
- Visual verification: run the dev server against the real backend (or mocked JSON) and
  capture light/dark Home screenshots at 1440×1000 with Playwright/Edge to compare with
  `home/light.png`, `home/dark.png`; fix discrepancies.

### 4.8 Out of scope (per assignment)

Canvas interaction redesign; Work / Global Agent implementation; account auth backend;
billing/inference; final Chat and Native implementation. Final Chat/Native routes host
existing capabilities and are improved in later phases.

## 5. Delivery status (Phase 1)

Implemented on `feat/desktop-ui-foundation` in small commits:

| Area | Deliverable |
| --- | --- |
| Audit & plan | This document (`docs/DESKTOP_UI_FOUNDATION.md`). |
| Tokens & themes | `frontend/src/styles/tokens.css` (light/dark/system via `data-theme` + `data-resolved-theme`, brand fonts, radii 12/20/24, motion 100–150–220 ms), `frontend/src/theme/theme.ts` (persisted `cuevell.theme`, OS `prefers-color-scheme` listener, footer cycle), Tailwind colour/font/radius tokens in `tailwind.config.js`. |
| Components | `Button`, `Input`/`TextArea`/`Select`/`Field`, `Modal` (focus trap, Escape, stacking), `Card`/`StatusDot`, `Badge`/`Kbd`, `SegmentedControl`/`Switch`, `Thumbnail`, `BrandMark`, `ContextualSidebar`, `ThemeChoice`. |
| Shell | 48px `AppHeader` with pinned Home tab, workspace tabs, `+` new tab, Search (Ctrl K) and Tasks; collapsible 64/208px `NavRail` in study order; 28px `StatusBar` with theme cycle; Search, Tasks and New Tab dialogs; `CanvasToolbar` for canvas-local actions; `EngineHubView` relocating the existing Launcher/Model/Connected Engine views under Settings. |
| Routing | Dependency-free hash router (`frontend/src/router/`): `#/home`, `#/chat`, `#/native`, `#/canvas`, `#/work`, `#/media`, `#/assets`, `#/templates`, `#/project`, `#/settings`, `#/engines`, `#/models`, `#/comfyui`, `#/webui`; unknown/empty hashes normalize to Home; back/forward and reload preserved. |
| Home | `HomeView` using real `/api/v1/projects`, `/api/v1/tasks/history`, `/api/v1/assets`, `/api/v1/creative/upload`, `/api/v1/agent/chat`: mode cards, filter, grid/list, pin/hide/restore (local preferences only), Projects + New project, Customize Home dialog, fixed 780px `HomeComposer` (`@` reference, `/` commands, paste/drop upload, model/ratio, Enter → Chat tab). No mock records. Discover stays hidden until a real data source exists. |
| Legacy theme bridge | Generated `frontend/src/styles/legacy-theme.css` (`node scripts/generate-legacy-theme.mjs`) remaps legacy Tailwind palette utilities to tokens in light mode; dark keeps original values. |
| Tests | Theme, router, shell stores, Home view, composer, shell components, route views, Settings engine-hub entry. Suite: 69 files / 361 tests passing; typecheck, lint and production build clean. |
| Visual checks | Playwright captures at 1440×1000 of Home light/dark/customize and every primary route in light/dark against mocked APIs; compared with `design-system/home/light.png` & `dark.png`. |

### Known gaps / follow-ups

- Discover section has no backend data source; it is hidden and the Customize toggle is
  stored but not rendered (no mock content).
- Curated Assets and Templates have no registries yet (honest empty states).
- Work (Global Agents) is a planned placeholder.
- Chat and Native phase-1 views host the existing agent/creative controls; the approved
  final Chat and Native prototypes are later phases.
- Settings and other legacy views use the theme bridge; migrating them individually to
  the new primitives is a follow-up.
- No PR was merged; review is required before merging `feat/desktop-ui-foundation`.
