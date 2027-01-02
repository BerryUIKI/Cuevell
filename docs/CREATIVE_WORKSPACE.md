# Creative workspace contracts

A workspace owns independent Chat runs, contextual Sessions, Native diagnostic drafts, canvases, media, curated assets, templates and Agent briefs. Optional project memberships group these objects by reference. Removing membership never deletes originals.

| Object | Rules |
| --- | --- |
| File and media item | Managed bytes or authorized external reference, stable ID, content digest, origin and availability. Report missing sources and support relinking. |
| Generation | Immutable input bindings, resolved prompt and parameters, provider, model, run, costs and zero or more outputs. Link derived media to source versions. |
| Placement | A canvas instance or explicit Chat attachment references a media version. Moving or deleting it does not change source bytes or trigger inference. |
| Creative asset | Explicitly curate character, product, scene or style with multiple media references, descriptions, constraints and usage links. |
| Template | Start with named Prompt variables and presets. Preview resolved values before generation. Pin versions so later edits preserve history. Workflow and composite recipes can follow. |

The implemented local data layer is documented in [LOCAL_WORKSPACE_ARCHITECTURE.md](LOCAL_WORKSPACE_ARCHITECTURE.md) and [LOCAL_WORKSPACE_API.md](LOCAL_WORKSPACE_API.md): versioned SQLite schema 6 (`media_files`, `generations`, `generation_outputs`, `workspace_assets`, `asset_versions`, `media_references`, `collections`), reversible legacy mapping, pinned version references and safe deletion.

## Omera handoff

First integration direction is selected images from Omera into Desktop. Preview the selection, import a managed copy with optional provenance, detect duplicates and report missing files. Do not run embedded workflows, scan the entire library or upload without authorization. Omera stays independently usable. A shared database, reverse sync and automatic library access are outside this scope.
