---
name: gpk-work
description: Use for choosing GPK next actions, creating Todos or clarifying Inbox captures into Tasks, advancing Task progress (start, wait, reschedule, complete), recording Task results and Outputs, or closing a Project whose Tasks are resolved.
---

# GPK Work

## References (Load on Demand)

- **Core protocols:** [MCP guide](../../guides/mcp.md), [conventions](../../knowledge/conventions.md), and [GPK templates](../../guides/templates.md)
- **Domain rules & Output exemplars (JIT):** Load [domain model](../../knowledge/domain-model.md) for lifecycle edge cases; consult [output.md](../../assets/templates/output.md) and [sample Output](../../assets/samples/outputs/attention-scaling-and-sdpa-benchmark.md) in the [sample GPK workspace](../../assets/samples/README.md) when recording an `Output`.

## 1. Choose a Next Action (`Focus`)

- Call `gpk_review_inventory` with `{ "cadence": "daily" }`:
  - **Rank concisely:** Present **1 top recommendation** (stating *why now*: overdue, critical unblocker, or highest-leverage step in an `active` Project) plus **1–2 alternatives** from executable `actions` (`active` Project Tasks and standalone Tasks only).
  - **Selection UI:** Use the host's **built-in question panel** when asking the user which action to start or clarify; ask about time/energy/context only if it changes the choice.
  - **Strict `held` & `waiting` separation:**
    - Never offer `held` Tasks (`planned` or `paused` Projects) as executable work, even when dated; mention them only if asking whether to activate/resume their Project.
    - List `waiting` Tasks separately as follow-up checks, and flag `discrepancies` without silently mutating them.

## 2. Create a Todo or Clarify an Inbox Capture

- **Read Inbox on triage:** Call `gpk_captures_get` (`{ "surface": { "name": "inbox" } }`, fetching `refs` only when nested blocks matter) and `gpk_projects_get` (`states: ["active", "planned"]`) when Project placement is relevant.
- **Low-friction creation (`gpk_tasks_create`):**
  - Create directly when the action and standalone vs. `Project` ownership are clear (optional `time: "YYYY-MM-DD"`, optional `project`, concise bullet context); ask only when ambiguous.
  - Pass `history` for already-closed historical Tasks, and disclose any cleanup notes in `Result.limits`.

## 3. Advance Tasks & Record `Output` Outlines

1. **Read current snapshot:** Call `gpk_tasks_get` (`targets`) for `version` and body.
2. **Apply compound update (`gpk_tasks_update` with `expected`):**
   - `transition`: `{ state, reason }` (`waiting` names the external blocker; `done` attests actual completion).
   - `time`: `"YYYY-MM-DD"` or `null` (date changes never alter state).
   - `project`: `{ target, reason }` (`null` for standalone).
   - `edits` / `append`: concise factual result bullets, `linksAdd`, and `activitySummary`.
3. **Natural `Output` & `Wiki` follow-through:**
   - **`Output` as Artifact Outline & Ledger (`gpk_outputs_create`):** Record finished deliverables using [output.md](../../assets/templates/output.md) as a `2–3` level **Propositional Outline + metrics table** linking to the external artifact (video, deck, repo/script, published doc), producing `Project`/`Task`, structural/storyboard/decision outline, and reuse takeaways; compile full narrative prose only when explicitly requested.
   - **Reusable subject synthesis:** Fold durable domain findings into a `Wiki` outline (`gpk_wikis_update` / `gpk_wikis_create`).

## 4. Close a Resolved Project

- Read `gpk_projects_get` (`targets`, `include: ["tasks"]`), resolve every remaining open `Task` with the user (`gpk_tasks_update`), then transition the `Project` to `completed` or `canceled` via `gpk_projects_update` (`transition`, concise outcome `append`, `activitySummary`, `expected`).

## Boundaries

- **Grants & verification:** Every write requires a persisted grant (`gpk_setup_open` on `unauthorized`). On `conflict`, re-read and confirm before retrying. Never mark unverified work `done` or auto-close a `Project` on last `Task` completion.
