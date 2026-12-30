# Desktop delivery roadmap

Use [D01–D09](PRD.md) for product acceptance. [M0–M6](LEGACY_ROADMAP.md) and [M7–M12](ROADMAP_POST_V0_1.md) retain historical context only. Existing completion claims confer no release status.

| Order | Deliverable | Exit evidence |
| --- | --- | --- |
| 0 | [Baseline audit](TECHNICAL_AUDIT.md) and migration fixtures | Reproduce current builds, map retained behavior and test rollback on project copies. |
| 1 | [CowBot integration](MODEL_GATEWAY.md) and execution contracts | Verify account separation, model access and pricing. Trace an authorized manual generation from request to stored output and billing record. Exercise uncertain responses. Define Work scope and checkpoints here. |
| 2 | Desktop Home, shared media and peer image modes | Pass D01–D07 with local and cloud evidence. Preserve the isolated launcher and engine management paths. |
| 3 | Work and spending controls | Validate cross-project memory and recovery without paid calls first. Enable paid automation only after phase 1 evidence and D08–D09 budget and risk tests. |
| 4 | Release qualification | Repeat all scenarios on clean Windows and existing installations. Check migration, security, cancellation, portable core CI and support matrix. Record blockers explicitly. |
| Later | Omera selection handoff, richer templates, Web and new media | Review each separately. Resolve cloud sync policy before storing user projects remotely. |

First implementation issue: compare configured CowBot public model prices with the authenticated catalog using a read-only adapter. Test stale, missing and image-specific rates before any paid request. Keep direct user generation available independently of autonomous spending.
