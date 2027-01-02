# Agent spending and time

Delivery depends on [gateway verification](MODEL_GATEWAY.md). Never perform a paid call to discover whether the user will authorize it.

## Task controls and autonomy

The task panel exposes Budget, Model, Aspect ratio, Resolution, Quality and applicable Duration controls. Default to Auto. Explicit choices are binding. Within approved scope the assistant may choose compatible models, draft sizes, candidate counts, tools and correction rounds. Preserve earlier versions. A fixed setting that cannot be satisfied requires a decision.

| Budget | Authorization |
| --- | --- |
| Auto | Estimate a task cap and request approval before spending. |
| Custom | Enforce the approved amount and currency across all task steps. |
| Unlimited | Require explicit selection and confirmation for this task and payer. No aggregate task cap. Balance, provider limits, per-call cost checks, expiry and cancellation still apply. |
| Local Only | No paid calls or remote fallback, including planning, enhancement and evaluation. Report device usage separately. |

Unlimited is a target product capability. Until the ledger supports it explicitly, keep the option unavailable. Never interpret an omitted cap, zero or a large numeric sentinel as Unlimited. This specification grants no permission to initiate real spending.

## Execution rules

1. Use local estimates or request a bounded planning allowance before paid reasoning. Present payee, model, work units, price version, estimated range, maximum, currency, expiry and scope. BYOK charges accrue at the selected provider. Local inference consumes device time without a CowBot API charge.
2. Confirm the selected budget mode and any applicable ceiling. Allow edit, approval or refusal. Reject expired or mismatched grants. Unknown prices require explicit review. Require a defensible upper bound for each paid call, even under Unlimited.
3. Atomically reserve the maximum incremental charge against remaining authorized funds before each concurrent call. Include outstanding reservations in the check. On insufficient headroom pause and request an increase. Show spent, reserved, remaining, estimated cost to finish and the shortfall. Offer Increase Budget, Adjust Plan or Stop with partial results. Never silently change payer, fixed model or quality.
4. Settle once per provider request against trusted usage. Release unused amounts after settlement. Hold uncertain charges through timeout, cancellation or restart. Reconcile before retry. A cache hit incurs no new inference charge.
5. Report approved, spent, pending and remaining amounts separately. A spending grant never grants file, upload or publication permission.

Stop when the goal is met, the user stops, required input is missing, a service fails, the next action is unauthorized or repeated attempts make no progress. Never infer permission to delete originals, publish, change credentials or cross project boundaries from a budget grant.

Test with fixtures. With $2 approved, $1.60 settled, no holds and $1.20 needed, pause before the next charge and request $0.80 more. Exercise denial and revised scope. Under Unlimited, reject an unpriced call, an unauthorized upload and a charge exceeding the balance. Verify Auto can choose a model but cannot override a fixed resolution.

## Time estimates

Show elapsed, queue and execution time separately for both local and hosted jobs. Use comparable runs by device or provider, model, resolution, steps and batch size. Show a range and update it as work completes. Account for parallel branches and exclude time waiting for approval. With insufficient samples display unknown and elapsed time. An ETA is advisory and cannot authorize more spending.

Test concurrent calls against one ceiling, rejected planning, duplicate settlement, expired grants, interrupted recovery, free cache reuse and first-run unknown ETA.
