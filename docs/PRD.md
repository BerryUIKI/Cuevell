# Cuevell Desktop image release requirements

The [Desktop interaction contract](DESKTOP_INFORMATION_ARCHITECTURE.md) defines navigation, terminology and state transitions. D01–D09 govern Desktop release acceptance.

| ID | Required outcome | Acceptance demonstration |
| --- | --- | --- |
| D01 | Desktop entry and optional projects | Start without sign-in. Open Chat and Canvas independently. Send a Home prompt and image to independent Chat. Access the global assistant from either surface. Reach Native through advanced tools. Group work into a project later. |
| D02 | Shared media and lineage | Generate a batch, send only selected results to Canvas and reference one in Chat. After restart verify shared identities, unchanged unrelated threads, parent links, branch restoration and safe placement removal. |
| D03 | Independent Chat and scoped Sessions | Verify two independent generations with no inherited inputs, optional AI enhancement and explicit image reuse. Continue a result in a Session. Ask for advice without rendering, then Generate using the answer. Switch Sessions and return via New Chat. Inspect the actual inputs for leakage. |
| D04 | Native diagnostics | Test explicit text, image and reference inputs with model-specific settings. Compare submitted parameters with user choices. Reject unsupported values. Prove direct Agent generation leaves Native state untouched. |
| D05 | Canvas editing and connections | Place, group, select, mask, inpaint, upscale and export without wiring. Connect two references to one operation and branch one result into two edits. Hide, restore and reopen connections without unintended generation. |
| D06 | Reusable resources | Curate a multi-reference character with constraints, reuse across two projects and resolve a Prompt template. Preserve earlier versions after edits. |
| D07 | Execution choice | Recommend API.COWBOT by default. Verify GPU-free cloud creation, optional NVIDIA engines and direct third-party BYOK without CowBot sign-in or charges. Test CowBot account revocation, upload disclosure, unsupported actions and durable outputs. Keep legacy installation, model safety and cache checks. |
| D08 | Global Agent continuity | Start a discussion in the panel, expand to full screen and resume the same task. Generate directly and edit a Canvas. Verify memory modes, isolation, permission revocation, pause, takeover, restart, termination and partial delivery in the [Agent scenarios](GLOBAL_AGENTS.md). |
| D09 | Autonomy, cost and duration | Exercise [budget modes](AGENT_BUDGET.md) with fixtures. Verify fixed parameters, Auto decisions, insufficient-budget requests, explicit Unlimited consent, separate action permissions, reconciliation and unknown ETA. |

## Local storage acceptance

Create media, projects, templates, chats and Agent memory while signed out. Sign in and out, restart offline and verify all content remains local and accessible. Confirm no workspace sync or cloud backup traffic. CowBot accounts cover identity, API access and billing only. Before remote inference disclose the destination and inputs. Send only authorized inputs and persist returned media locally.

Record build, environment, provider, models, run IDs, actual files, observed costs and failures with secrets redacted. No live spending without authorization. Mark unavailable hardware or provider evidence blocked. Mocks alone cannot establish release acceptance.

Later scope includes richer workflow authoring, composite templates, Omera transfer, hosted Web, optional synchronization subject to approval, video and audio. No subscription or forced account requirement for local use.
