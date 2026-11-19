# Scale-Driven Ingest & Plan Model

Authoritative model for planning, reviewing, executing, and auditing `gpk-ingest` across inputs of any shape or volume. Layout follows [ingest-plan.md](../assets/templates/ingest-plan.md); semantics follow [domain-model.md](domain-model.md); naming and outline authoring follow [conventions.md](conventions.md) and [templates.md](../guides/templates.md); scripts and MCP execution follow [batch-ingest.md](../guides/batch-ingest.md) and [mcp.md](../guides/mcp.md).

## 1. One Plan-First Model, Two Presentation Surfaces

- **Plan before writes:** Input count never predicts real scope (1 URL may be a 30-post series; 1 folder of 200 files may hold 185 noise artifacts). Every interactive `gpk-ingest` run probes read-only first (subtracting items prior to any `gpk_checkpoints` watermark) and presents an [Ingest Plan](../assets/templates/ingest-plan.md) **before** mutating GPK (unattended `Stop`-hook session retention is the sole exception).
- **Document-mutation count rule:** Each created, updated, or archived `Area`, `Project`, `Source`, `Wiki`, `Output`, `child-document` Project material, or populated historical `Daily Note` counts as `1` document (inline `Tasks` inside an already-counted `Project`/`Daily Note` and today's automatic single-line ingestion bullet add `0`).

| Surface | Trigger Threshold | Structure & Confirmation Flow |
|---|---|---|
| **In-Chat Plan** (Small Task) | `≤ 5` GPK doc mutations and `≤ 10` scanned items | Render header counts + propositional digest + optional `§1` + `§2 Target GPK Changes` (omit `§3–§5`) in chat; confirm via host's built-in question panel |
| **File-Based Plan** (Batch Task) | `> 5` GPK doc mutations or `> 10` scanned items | Write single file `<controlRoot>/ingest/<YYYY-MM-DD-slug>.md` (`§1–§5`) + `.scan/<slug>/baseline.json`; post concise overview + `file://` link; revise from disk annotations until confirmed; record `§5` audit ledger on completion |

## 2. Plan Hierarchy (Pure Lists, Zero Wide Pipe Tables)

Render plans in `preferences.contentLanguage` (or conversation language) using nested bulleted/numbered lists only:

- **Header & `§1 Items Needing Clarification`:**
  - **4 header bullets:** `Status` (`pending_review` $\rightarrow$ `revised` $\rightarrow$ `approved` $\rightarrow$ `executing` $\rightarrow$ `completed`), `Origins`, **raw source counts** (total: private full rewrite / public distillation / merged / clarification / discarded), and **planned GPK changes** (create / update / archive or manual remove).
  - **`§1` blockers first (omit when empty):** Ambiguous domain ownership, corrupted exports, cloud-evicted `dataless` files, or non-uploadable media (`> 100 MB`, `.key`, `.base`, `.canvas`, unexported `.excalidraw`).
- **`§2 Target GPK Changes` (Macro Blueprint First):**
  - Ordered `Areas` $\rightarrow$ `Projects & Tasks` $\rightarrow$ `Wikis` $\rightarrow$ `Outputs` $\rightarrow$ `Sources & Daily Notes` (omit untouched groups).
  - Group under **Create**, **Update**, and **Archive / Remove** (`Areas` $\rightarrow$ `inactive`, `Projects`/`Tasks` $\rightarrow$ `canceled`; GPK never deletes backend docs, so physical deletion is always flagged as manual user cleanup).
- **`§3 Source Material Details` (100% Item Accounting in Batch Plans):**

| Bucket | Review Priority & Material Kind | Disposition Rule |
|---|---|---|
| **`3.1 Suggested Discards`** | Semantic low-signal items (review first) | Unannotated stale clippings, digest wrappers, temp downloads—never dropped silently |
| **`3.2 Retain & Rewrite in Full`** | Private / first-hand / dead-URL / local media | Internal work docs, personal/finance/life notes, photos—**100% zero-loss retention** of facts and uploadable media in GPK Propositional Outline format |
| **`3.3 Summarize & Distill`** | Publicly retrievable live-URL works | Papers, articles, docs, courses—distill into a Propositional Outline + canonical URL while keeping **100% of personal annotations** |
| **`3.4 Merge & Fold`** | Concept stubs, project working notes, chat/commit logs | Fold into target `Wiki`, `Project` material, `Task` result, or `Daily Note` (never 1:1 stub `Wikis` or 1 `Source` per chat/commit) |
| **`3.5 Historical Logs & Timeline`** | Dated journal/activity entries | Dated actions $\rightarrow$ `Tasks`; brief progress $\rightarrow$ `Daily Note`; long/media daily records $\rightarrow$ private `Source` (`Notes`) via `dailyDate` |
| **`3.6 Mechanical Discards`** | Empty/query shells, installers, duplicates | `0`-body shells, Dataview indexes, blank templates, `.dmg`/`.pkg`/`.exe`, superseded cross-origin duplicates |

- **`§4 Overall Review Notes` & Per-Section `#### Review Notes`:** Users may annotate any `#### Review Notes` block, `§4`, add an indented sub-bullet under any numbered item in `§1–§3`, or edit lines directly in place.
- **`§5 Revision & Execution Log`:** Permanent audit trail recording revision passes, final completion counts, watermarks, skipped media, and the `[ID] origin → craftdocs://` ledger.

## 3. Multi-Origin Unification & Domain Integrity

- **Cross-origin deduplication & media rescue:** Match overlapping origins (e.g., Notion + Craft + Obsidian + `$HOME/Downloads`) and existing GPK records by canonical URL/DOI, `notion.so`/`craft.do`/`day://` IDs, or normalized title + date; keep the richest/latest text as primary, **rescue intact attachments from any surviving origin**, and route redundant copies to `3.6` (`superseded-duplicate`).
- **Curriculum & whole-book decomposition:** Split multi-year "Road to X" syllabi into `Area` strategy + a curriculum `Wiki` + at most the currently committed bounded `Project` slice; map unstarted `paused` items to `planned`, and preserve genuine historical dates (never migration timestamps).

## 4. Mandatory Disk Read-Back & Staged Execution

- **Disk read-back on every turn:** Before acting on any reply to a file-based plan, run `scripts/inspect-plan.mjs --plan "<controlRoot>/ingest/<slug>.md"` and read modified sections from disk (never relying on chat memory); apply all edits, log `§5 Revisions` (`Status: revised`), re-verify `accounting.balanced === true`, and re-confirm until `approved`.
- **Staged parallel execution:** Execute approved batch plans in dependency order (`Areas` $\rightarrow$ `Projects + Tasks + materials` $\rightarrow$ `Sources` with `recordInDaily: false` $\rightarrow$ `Wikis & Outputs` $\rightarrow$ disjoint `Daily Note` calendar windows $\rightarrow$ cross-slice `gpk_links`), checkpointing slices under `ingest/<slug>/<slice-id>` and writing the final `§5` ledger (`Status: completed`).
