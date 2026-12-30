# Repositioning audit

Static review of AI-Studio 42bcbc2. This is a migration plan, not runtime acceptance.

| Existing seam | Decision and next verification |
| --- | --- |
| backend/app/core/creative_tasks.py, CreativeTaskService.submit and cancel | Retain individual execution. Test restart recovery and cancellation before connecting persistent parent Work tasks. |
| backend/app/core/agent_service.py, process_chat and execute_proposal | Preserve conversational assistance. Require a common authorization check at dispatch and test that proposals cannot bypass it. |
| backend/app/core/provider_broker.py, ProviderBroker.request | Assess reuse for transport. No CowBot-specific integration surfaced in the reviewed app sources. Verify auth, request IDs, capability mapping and usage against [gateway checks](MODEL_GATEWAY.md). |
| ComfyUI and WebUI runners, model inventory and launcher | Keep local execution optional. Separate installation and local model readiness from provider routing. Repeat clean-machine and cloud-only tests. |
| Canvas, project storage and sidebar | Keep direct editing and optional sidebar access. Test migration of legacy project-owned files into shared media without changing originals. Add independent Work navigation. |
| Omera a40e7ca README and docs/API_CONTRACTS.md | Local indexing and prompt inspection overlap with media browsing. Start with [selected file transfer](CREATIVE_WORKSPACE.md). No cross-app transport has been verified. |

Before changing storage, inventory fixtures and current references, run baseline tests, dry-run migration on copies and compare media hashes, layouts and generation counts. Keep a rollback path.

## Desktop baseline at a66cfea

Windows, 2026-12-30. Documentation and concept assets only. These checks do not certify installation or paid generation.

| Directory | Command | Observed |
| --- | --- | --- |
| frontend | npm run build | TypeScript and Vite production build completed |
| frontend | npm test -- --maxWorkers=3 | 315 passed in 63 files |
| launcher | cargo test --offline --locked | 3 passed |
| backend | uv run --no-project --python 3.12 --with-requirements requirements.txt python -m pytest -q --disable-warnings | 543 passed, 19 failed, 1 skipped, 1 warning |

A targeted rerun with --lf --tb=short reproduced adapter errors and Windows PowerShell script restrictions. Five packaging tests invoke powershell.exe and cannot exercise the intended validation under the observed policy. Fourteen other failures span adapter execution (9), cancellation (1), canvas (2), provider service (1) and standalone worker (1). Generic adapter errors obscure the root cause. Do not treat those failures as evidence of a broken port contract or as passing tests.

## Ordered engineering backlog

1. Reproduce the standalone JavaScript fixture with pinned quickjs-ng in the worker environment. Compare import and initialization with the parent and the Python fixture. Retain isolation and redaction. Pass all 14 cases including cancellation and five-port validation.
2. Reproduce the five packaging guards on an approved Windows build host. Verify valid and invalid configurations reach the assertions. Record the shell version and policy without changing machine-wide settings.
3. Implement read-only CowBot catalog comparison per [roadmap](ROADMAP.md). Reject unpriced paid automation and distinguish image token rates. Require no live generation for this increment.
4. Build a disposable migration fixture with two threads in one project, two unassigned threads and one shared media item. In backend/app/storage/db.py assets use ON DELETE SET NULL but agent_conversations use ON DELETE CASCADE. Replace ownership with independent references before enabling project deletion in the new workspace. Verify transcript identity, file hashes, isolation, rollback and signed-out restart.
5. In frontend/src/stores/useAgentStore.ts state is keyed by project and bounded to 100 messages. backend/app/storage/conversation_store.py selects the latest per project and also supports loading by ID. Key the UI by thread ID. Verify switching threads never merges their histories.
6. Split placement from submission in frontend/src/stores/useCreativeStore.ts. It prepares canvas placeholders before generation. Keep placeholders for explicit Canvas actions and ensure a Native batch produces zero unsolicited placements. Reference selected outputs by media ID.
7. Reuse startup reconciliation in backend/app/main.py and backend/app/storage/task_store.py. Test crash after provider submission. Preserve outcome-unknown until settlement and verify no paid retry on restart.

Outstanding checks include clean-machine installation, desktop-runtime, GPU execution, real provider billing and data migration. No user project database was migrated.

## Verified Windows baseline after environment correction

The initial 19 failures were environment-dependent. With uv run --with-requirements the parent resolved quickjs from an overlay outside sysconfig purelib. Replaying the worker interpreter with -I -S and only purelib raised ModuleNotFoundError. A dedicated virtual environment keeps QuickJS in the expected directory without expanding worker access.

From backend in PowerShell, use a fresh environment and a process-scoped policy for the Windows packaging fixtures on a host permitting local scripts.

~~~powershell
uv venv --python 3.12 .pytest_cache/audit-env
$py = '.pytest_cache/audit-env/Scripts/python.exe'
uv pip install --python $py -r requirements.txt
$env:PSExecutionPolicyPreference = 'RemoteSigned'
& $py -m pytest -q -rs --tb=short
~~~

Python 3.12.11, Windows PowerShell child process reporting RemoteSigned. All 19 previously failing cases passed. Total before the catalog increment was 562 passed, one non-Windows permission test skipped and one Starlette deprecation warning. Backlog items 1 and 2 are closed for this environment. No application code, worker isolation or persistent host policy changes were required.
