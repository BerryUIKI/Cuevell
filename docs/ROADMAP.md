# Cuevell Desktop delivery roadmap

Use [D01–D09](PRD.md) for product acceptance. Prior plans are available in Git history. Existing completion claims confer no release status.

| Order | Deliverable | Exit evidence |
| --- | --- | --- |
| 0 | [Baseline audit](TECHNICAL_AUDIT.md) and migration fixtures | Reproduce current builds, map retained behavior and test rollback on project copies. |
| 1 | [CowBot integration](MODEL_GATEWAY.md) and execution contracts | Verify account separation, model access and pricing. Trace an authorized manual generation from request to stored output and billing record. Exercise uncertain responses. Define Agent scope and checkpoints here. |
| 2 | Desktop Home, Chat, Sessions, Canvas and shared media | Pass D01–D07 with local and cloud evidence. Preserve the isolated launcher and engine management paths. |
| 3 | Global Agent and spending controls | Validate cross-project memory and recovery without paid calls first. Enable paid automation only after phase 1 evidence and D08–D09 budget and risk tests. |
| 4 | Release qualification | Repeat all scenarios on clean Windows and existing installations. Check migration, security, cancellation, portable core CI and support matrix. Record blockers explicitly. |
| Later | Omera selection handoff, richer templates, Web and new media | Review each separately. The first release stores creative data locally only. Any future sync requires separate approval. |

Next Desktop design pass should verify Home, independent Chat, Session context and panel-to-workspace continuity against the [interaction contract](DESKTOP_INFORMATION_ARCHITECTURE.md). Keep paid execution disabled during verification.
