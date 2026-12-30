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
