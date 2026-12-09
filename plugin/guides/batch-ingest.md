# Plan-First & Batch Ingest (Operational Guide)

Operational script and MCP procedure for `gpk-ingest`, implementing [ingest-plan.md](../knowledge/ingest-plan.md) and [templates/ingest-plan.md](../assets/templates/ingest-plan.md). Follow [mcp.md](mcp.md), [domain-model.md](../knowledge/domain-model.md), [templates.md](templates.md), and [conventions.md](../knowledge/conventions.md).

## 1. Read-Only Probe, Watermarks & Baseline Scan

1. **Workspace & watermarks:**
   - Call `gpk_status` (`{ "include": ["grants", "setup"] }`) for `controlRoot` (default `~/.gpk`), `preferences`, `customTemplates`, grants, and `setup.files.uploads`.
   - On recurring origins (folders, chats, repos), read `gpk_checkpoints` (`action: "read"`, `key: "ingest/<kind>/<scope>"`) and exclude already-processed items.
   - Query matching GPK `Areas`, `Projects`, `Sources`, `Wikis`, and `Outputs` to reuse/update existing records rather than duplicating them.
2. **Input scan (zero backend writes):**
   - **Local folders (`$HOME/Downloads`, PDF dirs) or `1..N` vaults:**
     ```bash
     node <skill-root>/scripts/scan-origins.mjs \
       --origin "<id1>=/abs/path/1" \
       --origin "<id2>=/abs/path/2" \
       --out "<controlRoot>/ingest/.scan/<YYYY-MM-DD-slug>"
     ```
     Inspect `datalessCount` in `summary.json` before hydrating cloud-evicted trees, then fan out read-only subagents across `shards/*.json` so 100% of non-mechanical prose informs its digest and GPK target.
   - **URLs, channels, books, or remote chat/repo feeds:** Fetch read-only, peel secondary commentary wrappers to primary works, and cluster related chat/commit items into coherent topic/Project/day units.

## 2. Author & Revise the List-Based Plan

Render per [ingest-plan.md](../assets/templates/ingest-plan.md) in `preferences.contentLanguage` (or conversation language) using pure nested/numbered lists:

- **Small task (`≤ 5` GPK doc changes and `≤ 10` scanned items):** Render compact plan in chat (header + propositional digest + optional `§1` + `§2`) and confirm via the host's built-in question panel.
- **Batch task (`> 5` GPK doc changes or `> 10` scanned items):**
  1. Write `<controlRoot>/ingest/<YYYY-MM-DD-slug>.md` + `<controlRoot>/ingest/.scan/<YYYY-MM-DD-slug>/baseline.json` (`{ items: [{ id, originKeys, rawBlock }], blueprintLines }`).
  2. Verify `node <skill-root>/scripts/inspect-plan.mjs --plan "<controlRoot>/ingest/<YYYY-MM-DD-slug>.md"` reports `accounting.balanced === true`, then post the top summary + clickable `file://` link.
  3. **On every user reply:** Run `inspect-plan.mjs --plan` first to read disk `Review Notes` / `批注`, `§4`, and inline item/blueprint edits; apply changes, log `§5 Revisions`, update `baseline.json`, set `Status: revised` (`已修订`), and re-confirm until clean (`approved` / `已确认`).

## 3. Staged Parallel Execution & `§5` Audit Ledger

Author all GPK bodies as **Propositional Outlines + narrow `4–6` col tables** per bound/bundled templates and two-layer language rules—stripping raw YAML frontmatter, duplicate `# Title` lines, Dataview blocks, and dead `day://` links, and converting non-Task `[ ]`/`[x]` in prose to `☐`/`☑`.

- **Small in-chat plan:** Execute confirmed mutations and report clickable `craftdocs://` links.
- **File-based batch plan:** Save `ingest/<slug>` in `gpk_checkpoints`, mark `Status: executing` (`执行中`), cap concurrent Craft writers at `2–3` (`~85–100` req/min budget), and checkpoint slices under `ingest/<slug>/<slice-id>`:

| Stage | Target Entities | Key Execution Rules |
|---|---|---|
| **1 & 2** | `Areas` $\rightarrow$ `Projects` + `Tasks` + `materials` | Establish `AreaRef`s first; pass `initialTasks` on active/planned Projects (`☐`/`☑` prose + genuine closure dates on historical closed Projects) |
| **3** | `Sources` | Parallel writes (`recordInDaily: false` on batch/historical items; `Articles`/`Papers`/`Books`/`Courses`/`Talks`/`Notes`/`References` subfolders, never `Sessions`); **100% fact + media fidelity** on `3.2` private items; Propositional Outline + **100% user annotations** on `3.3` public works |
| **4** | `Wikis` & `Outputs` | Compile canonical Propositional Outlines & `Output` artifact ledgers citing verified `block://<id>` refs |
| **5** | `Daily Notes` & Timeline | Partition `3.5` items into **disjoint calendar windows** (`YYYY` / `YYYY-QN`): dated actions $\rightarrow$ `gpk_tasks_create`; brief logs $\rightarrow$ `gpk_daily_record`; long/media daily notes $\rightarrow$ `gpk_sources_create` (`folder: "Notes"`, `recordInDaily: true`, `dailyDate`) |
| **6** | `Links`, Watermark & `§5` Ledger | Add cross-slice `gpk_links`, advance origin watermark checkpoint, write `§5 Execution Summary` + `Record Ledger` into `<YYYY-MM-DD-slug>.md`, and set `Status: completed` (`已完成`) |

## 4. Media Fidelity, Upload Limits & Idempotent Recovery

- **Local attachments:** URL-decode paths, rescue from the intact origin, and place **alone on its own line** as `![alt](<file:///abs/path.png>)` or `[name](<file:///abs/path.pdf>)` (use `originalFile: "file:///..."` for standalone PDFs/eBooks).
- **Heavy media (`> 40` files):** Include prose + first `≤ 35–40` files on `*_create`, then upload remaining chunks (`≤ 35–40` files each) via sequential `*_update` `append` calls (`edits` and `Task` bodies do not upload `file://`).
- **Unsupported / oversize files (`> 100 MB`, `.key`, `.base`, `.canvas`, unexported `.excalidraw`):** Retain all prose (including `.excalidraw.md` text labels), note local path + limit in provenance, and list in `§5 Skipped Media`.
- **Idempotent recovery:** On `partial`/`uncertain` errors, inspect `error.affected` and read back via `gpk_<role>_get`; repair empty/partial shells with `gpk_<role>_update` (`replaceContent` / `append` + `expected`), never re-running `*_create`.
