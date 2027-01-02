# Cuevell Desktop information architecture

This is the target product contract for [Desktop acceptance](PRD.md). It supersedes earlier studies of peer modes, default conversational Chat and a separate Work persona. It does not certify the shipping build.

## Entry points

| Surface | User intent | Entry and scope |
| --- | --- | --- |
| Home | Start or resume work | Lead with Chat and Canvas. Keep recent projects and creations accessible. A project is optional. |
| Chat | Generate or edit an image | One navigation item. The selected destination determines whether earlier turns are in scope. |
| Canvas | Arrange and edit visually | Open a free canvas or an existing canvas. Support direct manipulation and optional high-level connections together. |
| Cuevell Agent | Discuss or delegate a goal | A global control available on every surface. Expand its side panel into a full workspace without changing the assistant. |
| Native | Inspect model behavior | Secondary advanced entry for ComfyUI, WebUI and direct API controls. Never require a visit to Native to create an image. |
| Library, Projects, Templates | Find and reuse work | Shared history, organized resources and optional project boundaries. |
| Models, Settings | Configure capabilities | Models, engines, accounts, instructions, memory, action permissions and spending controls. |

These are available independently. Opening a workspace or moving between them never starts inference. Explicit selections and authorized task destinations determine placement.

## Chat navigation and composer

Use **Chat** for the independent destination and **New Chat** for the action that opens a fresh independent composer. Place **New Session** and saved conversations under **Sessions**. Do not add Quick, Create, Context or a second Agent mode label. A selected Session shows its title and a clear way back to Chat.

| Action | Inputs and result |
| --- | --- |
| Open Chat or choose New Chat | Start with no Session selected. Each send uses only the current prompt, explicit images, generation settings and optional AI prompt enhancement. Generate or edit immediately. Do not create a Session implicitly. |
| Browse history or attach an image | Viewing a result adds no context. A visible removable reference supplies that image for the current request only. Neither history nor the previous prompt follows it implicitly. |
| New Session or select a Session | Enter continuous creation. Resolve relative instructions against this Session's ordered turns, selected images, settings and Session instructions only. Start a new Session empty. |
| Continue in Session | Pick a new or existing Session. Preview and transfer just the selected image version and its generation information. Open an unsent draft. Cancel leaves both destinations unchanged. |
| Generate | Request an image or edit directly, subject to readiness, budget and permissions. Missing input produces an actionable explanation. Do not silently switch to text discussion. |
| Ask | In a Session only, send a text question and return a written answer. Do not enqueue image work or invoke workspace tools. The next Generate can use the answer. Paid reasoning still requires authorization. |
| Leave or switch Sessions | Preserve each draft and history separately. Clear implicit context when returning to independent Chat. Never carry one Session into another. |

**Interaction default for validation.** Put a small Ask toggle next to the primary action at the bottom of the Session composer. Off by default. While on, label the button Ask and use the same action for keyboard submission. Keep the choice visible across turns in that Session. Reset to Generate when changing destinations. Independent Chat has no Ask toggle.

**Example.** Generate a cat, then a dog in Chat. The dog request contains no cat context. Continue with the dog in a Session, ask why its lighting looks flat, then generate a version using the advice. Returning to Chat drops both the dog and the advice unless explicitly supplied.

## Canvas and Native

Canvas users can select, mask, move, group, edit and export directly. They can also wire images, prompts and creative operations, branch from one source and combine several references. Make roles such as character, style and composition visible. Hide or reveal connections without losing them. Changing a source marks affected results stale. Recompute only on request or under an authorized task. Keep the five execution port types internal to the workflow contract.

Native exposes supported raw parameters, requests and diagnostics with secrets redacted. Agent can call the same underlying capabilities without navigating the user to Native or overwriting a debugging session. Direct Native requests preserve chosen parameters without implicit rewriting.

## One global assistant

The side panel, full-screen Agent home and contextual Ask Cuevell actions share one assistant, conversation identity, task checkpoints and permissions. The panel can stay open across workspaces. The full view shows conversations, active and historical tasks, deliverables and spending. Both support discussion, explicit image generation and opening or creating a Canvas for authorized edits. Preserve manual changes and let users pause, redirect or take over.

A standard message can be discussion only. Provide an explicit Generate Image action that cannot be interpreted as a request for advice. Preview selected inputs, scope and destination before delegation. Session Ask never grants global access. See [Agent context and memory](GLOBAL_AGENTS.md) and [budget rules](AGENT_BUDGET.md).
