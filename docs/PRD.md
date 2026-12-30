# Cuevell Desktop image release requirements

[Discovery](PRODUCT_DISCOVERY.md) defines intent. D01–D09 govern Desktop release acceptance.

| ID | Required outcome | Acceptance demonstration |
| --- | --- | --- |
| D01 | Free Windows Desktop, optional projects | Start locally without sign-in. From Home open each peer mode and Work independently. Send text and an image from Home to a new thread. Group existing work into a project later. |
| D02 | Shared media and lineage | Generate a batch, send only selected results to Canvas and reference one in Chat. After restart verify shared identities, unchanged unrelated threads, parent links, branch restoration and safe placement removal. |
| D03 | Chat isolation | Iterate in one conversation, preview, download and save an asset. A second thread sees only explicitly referenced material. |
| D04 | Native precision | Run text-to-image, image-to-image and reference input. Compare submitted prompt, dimensions and settings with user choices. Reject unsupported inputs without silent substitution. |
| D05 | Canvas editing | Place, group, select, mask, inpaint, upscale and export without wiring. Run a curated workflow separately and restore the original. |
| D06 | Reusable resources | Curate a multi-reference character with constraints, reuse across two projects and resolve a Prompt template. Preserve earlier versions after edits. |
| D07 | Execution choice | Recommend API.COWBOT by default. Verify GPU-free cloud creation, optional NVIDIA engines and direct third-party BYOK without CowBot sign-in or charges. Test CowBot account revocation, upload disclosure, unsupported actions and durable outputs. Keep legacy installation, model safety and cache checks. |
| D08 | Work continuity | Complete the [cross-project scenario](GLOBAL_AGENTS.md) including revocation, mid-task edits, takeover, pause, restart, termination and partial delivery. |
| D09 | Spending and duration | Pass the [budget tests](AGENT_BUDGET.md). Demonstrate a paid plan blocked before approval, a separate high-risk confirmation, reconciled cost and honest ETA uncertainty. |

## Local storage acceptance

Create media, projects, templates, chats and Work memory while signed out. Sign in and out, restart offline and verify all content remains local and accessible. Confirm no workspace sync or cloud backup traffic. CowBot accounts cover identity, API access and billing only. Before remote inference disclose the destination and inputs. Send only authorized inputs and persist returned media locally.

Record build, environment, provider, models, run IDs, actual files, observed costs and failures with secrets redacted. No live spending without authorization. Mark unavailable hardware or provider evidence blocked. Mocks alone cannot establish release acceptance.

Later scope includes richer workflow authoring, composite templates, Omera transfer, hosted Web, optional synchronization subject to approval, video and audio. No subscription or forced account requirement for local use.
