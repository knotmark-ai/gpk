---
name: gpk-review
description: Use for GPK daily operational reviews, weekly outcome and shared-capacity reviews, monthly Area strategic and Wiki-lint reviews, or ad-hoc replanning, writing confirmed decisions back to Areas, Projects, Tasks and Wikis.
---

# GPK Review

## References (Load on Demand)

- **Core protocols:** [MCP guide](../../guides/mcp.md) and [conventions](../../knowledge/conventions.md)
- **Domain rules & exemplars (JIT):** Load [domain model](../../knowledge/domain-model.md) for lifecycle edge cases; consult [sample Project](../../assets/samples/projects/minimal-transformer-implementation.md) in the [sample GPK workspace](../../assets/samples/README.md) for dated review entries.
- **Disambiguation:** Route `.gpk/ingest/` batch plan annotations or ingest audit checks to **`gpk-ingest`**, never `gpk-review`.

## 1. Snapshot & Spotlight Exceptions Only

Call `gpk_review_inventory` (`{ "cadence": "daily" | "weekly" | "monthly" }`, optional `horizonDays`):
- **Signal over noise:** Report `population.coverage` / `population.gaps` **only** on actual GPK read/traversal failures (`coverage !== "complete"`). Output a compact pulse summary and surface **only items needing a decision**:

| Cadence | Extra Reads | Exception Lens |
|---|---|---|
| **Daily** (Operational) | None unless inspecting a specific `Task` | Unclarified Inbox `captures`, `overdue` & `today` Tasks, stalled `doing` Tasks, `waiting` follow-ups, `discrepancies` (`held` Tasks surfaced only if asking to activate/resume their Project) |
| **Weekly** (Outcome & Capacity) | `gpk_projects_get` (`targets`, `include: ["area", "tasks", "materials"]`) | (1) Did completed `Tasks` move observable `KRs`? (2) `no-next-action` / `all-waiting` / `overdue` signals; (3) combined `active` workload vs. **shared capacity**; (4) recalibrate provisional `KRs`, split slices, activate `planned`, pause, or cancel invalidated Projects |
| **Monthly** (`Area` & `Wiki` Lint) | `gpk_areas_get`, `gpk_links` (`action: "query"`), `gpk_wikis_get` | (1) **`Area` alignment:** active Projects vs. `Vision`, `Responsibilities`, and bottom lines; (2) **`Wiki` Lint:** cross-Source contradictions, stale/ungrounded claims, duplicate/orphan pages, or matured open questions ready for research or a new `Project` |
| **Ad hoc** (Replan) | Affected `gpk_projects_get` (`include: ["tasks"]`) | Scope/timeline discrepancy vs. fixed external commitments |

## 2. Confirm Dispositions & Write Back

- **Confirm via built-in question panel:** Present concrete disposition options for each exception (add next Todo, reschedule, follow up `waiting`, reorder `taskOrder`, recalibrate `KRs`/`Strategy`, repair `Wiki` outline gaps, or transition a `Project`) and wait for user confirmation.
- **Persist confirmed changes as concise outline bullets:**
  - **`Project`:** One compound `gpk_projects_update` (`append`/`edits` dated review bullets, `taskOrder`, `primaryArea`, `transition`, `activitySummary`, `expected`).
  - **`Task` / `Area` / `Wiki`:** `gpk_tasks_create` / `gpk_tasks_update`, `gpk_areas_update`, and `gpk_wikis_update` (preserving Propositional Outline structure).
  - **`Daily Note`:** Log review completion via `activitySummary` on the final update or `gpk_daily_record`.

## Boundaries

- **Grants & invariants:** Every write requires a persisted grant (`gpk_setup_open` on `unauthorized`). Never mark a `KR` met without evidence, never auto-activate a `planned` Project, never close a `Project` with open `Tasks` or partial coverage, and never treat an unconfirmed Agent suggestion as a commitment.
