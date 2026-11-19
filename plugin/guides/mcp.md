# Calling GPK MCP

The host launches GPK's stdio bridge from `.mcp.json`, connecting to the shared local GPK service. Call GPK MCP tools directly—never bypass grants via internal scripts, raw CLIs, manual credential edits, or third-party connectors.

## 1. Optimistic Invocation, Console Boundary & Concurrency

- **Call target tools directly (no ceremonial preflight):**
  - Discover tools on server `gpk` (preserving host prefix) and invoke the target `gpk_*` tool directly.
  - On `onboarding: "required"` failures, route to `gpk-setup`.
  - Call `gpk_status` explicitly only when checking readiness, `preferences`, `customTemplates`, or `include` views (`grants`, `capabilities`, `templates`, `setup`).
- **Browser-only console boundary (`gpk_setup_open`):**
  - Backend credentials (e.g., Craft `Connect All Documents` Space API URL + optional key) and workspace creation/adoption (persisting non-destructive grants across GPK's 7 bound containers) run **exclusively in the user's browser**.
  - Never fetch or submit the one-time setup URL yourself; if `opened: false`, display the URL and wait.
- **Optimistic concurrency & edit modes:**
  - Read first and pass `version` as `expected` on `*_update`, `gpk_links`, and `gpk_checkpoints`.
  - `edits`: literal replacement inside one unique block (preserving or updating multi-level outline indentation).
  - `append`: add trailing blocks (multi-level outlines, tables, headings) without matching existing text.
  - `replaceContent` (with `expected`): recover an interrupted empty record body only.
- **Native checkboxes:** Create `- [ ]` Tasks exclusively via `gpk_tasks_*` or `gpk_projects_create.initialTasks`; use `☐` / `☑` in prose.

| Failure / Signal | Meaning | Safe Recovery |
|---|---|---|
| `unauthorized` | Target outside bound GPK containers, ungranted op (`links.remove`), or stale grants | Direct user to `gpk_setup_open` to sync workspace permissions |
| `conflict` | Record mutated since read, or domain precondition failed (e.g., open Tasks on Project close) | Re-read current snapshot, show diff/blocker, and confirm before retrying |
| `partial` / `uncertain` | Partial backend writes may already exist | Check `affected`, `completedSteps`, `failedStep`, `next`; retry **only** remaining steps (never duplicate `affected` refs) |
| `limits` / `coverage !== "complete"` | Partial traversal, sanitized template, or skipped cleanup | Disclose material limits accurately |

## 2. Conventions, Templates & Question Panels

- **Language & Propositional Outlines:** Follow [conventions.md](../knowledge/conventions.md) (`metadataLanguage` vs. `contentLanguage`, `2–3` level Propositional Outlines + narrow tables, `Output` as Artifact Outline & Ledger, `block://` vs. `craftdocs://`) and [templates.md](templates.md) (`customTemplates.<role>` priority over bundled defaults).
- **Question panel execution:**
  - Print the digest/findings **once** before calling the host's selection panel (`request_user_input` / `request_user_input_async` in Codex, `AskUserQuestion` in Claude Code, `ask_question` in Antigravity).
  - **Synchronous panels:** Wait for selection and execute without re-printing the digest.
  - **Codex `request_user_input_async` (`{"accepted": true}`):** Never `sleep` or print a duplicate summary—end the turn cleanly. When only `request_user_input_async` is exposed, append a one-time session tip to run `codex features enable default_mode_request_user_input` (or click **Enable for Codex** in `gpk open`) and restart Codex.

## 3. Daily Note Sections (`Today's Ingestions` & `Today's Progress`)

Matches [daily-note.md](../assets/templates/daily-note.md):
- **`## Today's Ingestions`:** Populated automatically by `gpk_sources_create` (`recordInDaily` defaults to `true`; pass `false` on historical batch imports, or `dailyDate` for dated journal extractions) and `gpk_sessions_apply`. `activitySummary` line 1 records discovery provenance (`https://` allowed), and `\n- ...` lines become indented commentary sub-bullets.
- **`## Today's Progress`:** Populated by `activitySummary` on `*_create` / `*_update` and standalone `gpk_daily_record` (headline + optional `\n- ...` indented sub-bullets + optional `related` ref; no `block://` or task checkboxes in `activitySummary`).

## 4. The 28 MCP Tools

| Group | Tools | Key Capabilities |
|---|---|---|
| **System & Preferences (3)** | `gpk_status`, `gpk_setup_open`, `gpk_preferences_update` | Readiness, browser console launch, optimistic preference updates |
| **Captures & Daily (2)** | `gpk_captures_get`, `gpk_daily_record` | List/read Inbox or dated Daily Note; log standalone daily progress |
| **Areas (3)** | `gpk_areas_get`, `gpk_areas_create`, `gpk_areas_update` | Active/inactive direction, context, staged strategy |
| **Projects & Materials (3)** | `gpk_projects_get`, `gpk_projects_create`, `gpk_projects_update` | `include: ["area","tasks","materials","links"]`, compound `initialTasks`/`materials`/`links`, `taskOrder`, `transition` |
| **Tasks (3)** | `gpk_tasks_get`, `gpk_tasks_create`, `gpk_tasks_update` | Single or batch `items[]`, `time`, `project` assignment, `transition` |
| **Sources (3)** | `gpk_sources_get`, `gpk_sources_create`, `gpk_sources_update` | On-demand `folder` (`"Books"`, `"Papers"`, etc.; `"/"` for root), `originalFile`, Daily Note log |
| **Wikis (3)** | `gpk_wikis_get`, `gpk_wikis_create`, `gpk_wikis_update` | Reusable subject syntheses, optional `folder` |
| **Outputs (3)** | `gpk_outputs_get`, `gpk_outputs_create`, `gpk_outputs_update` | Deliverable outlines & artifact ledgers, optional `folder` |
| **Links & Review (2)** | `gpk_links`, `gpk_review_inventory` | `query`/`add`/`remove` cross-record links; single-call cadence snapshot |
| **Sessions & Checkpoints (3)** | `gpk_sessions_next`, `gpk_sessions_apply`, `gpk_checkpoints` | Agent transcript retention ([session-ingestion.md](session-ingestion.md)) and local `.gpk` checkpoints |

- **Non-destructive surface:** Entity deletion, archiving, and restoration are intentionally omitted from MCP so Agent calls never destroy or hide user records.
