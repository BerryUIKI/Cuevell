# Agent spending and time

Delivery depends on [gateway verification](MODEL_GATEWAY.md). Never perform a paid call to discover whether the user will authorize it.

1. Use local estimates or request a bounded planning allowance before paid reasoning. Present payee, model, work units, price version, estimated range, maximum, currency, expiry and scope. BYOK charges accrue at the selected provider. Local inference consumes device time without a CowBot API charge.
2. Ask for a task ceiling. Allow edit, approval or refusal. Reject expired or mismatched grants. Unknown prices require explicit review. Block unattended paid dispatch without a defensible upper bound.
3. Atomically reserve the maximum incremental charge against remaining authorized funds before each concurrent call. Include outstanding reservations in the check. On insufficient headroom pause and request an increase. Never silently switch payer or model.
4. Settle once per provider request against trusted usage. Release unused amounts after settlement. Hold uncertain charges through timeout, cancellation or restart. Reconcile before retry. A cache hit incurs no new inference charge.
5. Report approved, spent, pending and remaining amounts separately. A spending grant never grants file, upload or publication permission.

## Time estimates

Show elapsed, queue and execution time separately for both local and hosted jobs. Use comparable runs by device or provider, model, resolution, steps and batch size. Show a range and update it as work completes. Account for parallel branches and exclude time waiting for approval. With insufficient samples display unknown and elapsed time. An ETA is advisory and cannot authorize more spending.

Test concurrent calls against one ceiling, rejected planning, duplicate settlement, expired grants, interrupted recovery, free cache reuse and first-run unknown ETA.
