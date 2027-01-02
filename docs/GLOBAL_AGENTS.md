# Work and Global Agents

Work opens from anywhere and restores the active brief, sources, plan, decisions and deliverables. The user can revise a goal mid-run, pause, take over one step, resume in another session or terminate. Do not promise background execution while Desktop is closed.

## Example acceptance journey

1. Ask Work to reuse project A's approved style and project B's character for a new campaign. Show source references and request missing permissions. Never infer permission from a name match.
2. Retrieve only authorized preferences, creative memory, project notes, asset versions and task state. Support inspecting, editing, disabling and deleting memories. Keep ordinary Chat transcripts private to their thread. Revocation invalidates derived context before the next call.
3. Show a plan with destinations, estimates and approval requirements. Work may invoke the same creative operations as Native with explicit arguments. Opening Native manually never invokes an Agent.
4. Save child steps with dependencies, input snapshots, run IDs, approvals and output links. Pause stops new dispatch. On revision invalidate affected pending steps and approvals. Preserve finished work.
5. Restart after one completed step and one uncertain submission. Reconcile the latter before continuing. Show partial results, unresolved charges and blocked steps. A human takeover prevents competing dispatch.
6. Deliver a reviewable collection with provenance, export links, elapsed time and actual or pending costs.

## Independent controls

Low-risk reads may run automatically. Record medium-risk reversible edits. Confirm destructive changes, publication and other high-risk actions individually. Scope approval to the exact action and target. Apply the [budget policy](AGENT_BUDGET.md) separately to every paid Agent operation, including Chat assistance.

## Desktop background checks and notifications

New tasks default to background checks. Turn off **Continue approved checks** before saving to keep the previous foreground behavior. The local backend resumes opted-in checks after startup, including tasks for other projects. It never grants a new render approval. Closing the backend suspends processing. Missing run records and uncertain outcomes require reconciliation, never automatic resubmission.

Open a project to see its pending completion and decision notices. **View task** opens that revision's task at its current state. Dismissing a notice does not stop the task. If the host supports browser notifications, enable them from **Agent tasks**. When the window is hidden, system alerts contain a status only. In-app notices remain available without system permission.

## Optional visual review

1. Use a compatible local llama-server build and a vision model in the managed engine's `models/llm/` directory. Pair the weights with their matching projector, for example `studio.gguf` and `studio.mmproj.gguf`. Restart the managed model after placing the files. No model is downloaded by the review feature.
2. Select a local image checkpoint in the task editor. Enable **Review visual intent locally** and check that the running server reports vision support. This setting is independent of document correction limits.
3. Review the prompt and approve each render. Technical checks run first. If they pass, the managed local model receives a preview of up to 1024 pixels on the longest side, the goal and the planned prompt. The reviewer receives no separate memory notes or account credentials.
4. Inspect the subject, composition and style evidence. Unavailable evaluation, ambiguous subjects, mismatches and uncertain judgments require a human decision. Suggestions are advisory. Preparing another render returns to the approval gate.

A pass reflects a model judgment, not a guarantee of artistic quality. Validate the intended model and projector together on the target device before relying on this feature.
