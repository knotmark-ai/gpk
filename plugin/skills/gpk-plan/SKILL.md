---
name: gpk-plan
description: Use for interrogating the user's underlying goals from first principles, establishing or updating continuing Areas (Vision, Responsibilities, Context and Strategy), designing bounded goal-driven Project slices within shared capacity, mapping how Sources serve that path, or reorganizing Tasks.
---

# GPK Plan

## References (Load on Demand)

- **Core protocols:** [MCP guide](../../guides/mcp.md), [conventions](../../knowledge/conventions.md), and [GPK templates](../../guides/templates.md)
- **Domain rules & exemplars (JIT):** Load [domain model](../../knowledge/domain-model.md) for lifecycle/invariant edge cases; consult [project.md](../../assets/templates/project.md), [sample Area](../../assets/samples/areas/ai-foundation-models.md), and [sample Project](../../assets/samples/projects/minimal-transformer-implementation.md) when drafting new records.

## 1. Frame a Goal, Area & Bounded Project

1. **Inspect current commitments & shared capacity:**
   - Call `gpk_areas_get` (`{}`) and `gpk_projects_get` (`{ "states": ["active", "planned"] }`) to read existing `Areas`, active workload across all `active` Projects, and `customTemplates`.
2. **Interrogate the Goal from first principles:**
   - **Never mirror a `Source` into a checklist:** Separate topic curiosity from a concrete user outcome (e.g., [Minimal Transformer Implementation & Profiling](../../assets/samples/projects/minimal-transformer-implementation.md) derives a bounded local slice under [AI & Foundation Models](../../assets/samples/areas/ai-foundation-models.md) rather than copying cluster pretraining runs from its `Sources`).
   - **Clarify unstated outcomes in plain text:** Ask concisely for the real *Why*, starting baseline, realistic shared capacity across active work, and observable proof of success.
   - **Confirm structure via built-in panel:** Once the goal is stated, confirm `Area` ownership, bounded `Project` slice vs. single `Task`, and `active` vs. `planned` commitment via the host's built-in question panel.
3. **Anchor the `Area` & size the `Project` as Propositional Outlines:**
   - **Propositional Outline authoring:** Draft `Area` and `Project` bodies as crisp `2–3` level propositional outlines + narrow tables (`1 bullet = 1 self-contained proposition` with scope/metric), never narrative prose walls.
   - **`Area` anchor (`gpk_areas_create` / `gpk_areas_update`):** Capture `Vision & Responsibilities` (with scope boundaries so subtopics stay `Wikis`, not separate `Areas`), `Current Context`, and staged `Strategy & Current Focus`.
   - **Short, evidence-complete `Project` slice:** Target **1–2 weeks** where practical (discuss splitting beyond ~1 month), weighing active effort, shared capacity, and outcome-evidence latency separately. Keep later stages in `Area` strategy or `planned` Projects (`planned` Tasks stay outside daily `Focus` and never auto-activate).
   - **`Objective` & outcome `KRs`:** State one clear `Objective` (1–2 sentences) and `1–3` observable outcome `KRs` (`provisional` thresholds allowed during baseline discovery; never activity/reading counts). Commit `active` only when combined active effort fits shared capacity.
4. **Persist in one compound call (`gpk_projects_create`):**
   - Pass ordered `initialTasks`, single-project `materials` (`inline` or `child-document`), `links`, and `activitySummary` (`paused`/`completed`/`canceled` require `history`).
   - Report created `Project` and `Task` references; on `partial`, inspect `completedSteps` and `affected` and retry only remaining steps.

## 2. Revise an Existing Plan or Area

- **Read current snapshot:** Call `gpk_projects_get` (`targets`, `include: ["area", "tasks", "materials", "links"]`) or `gpk_areas_get` for `version`.
- **Compound Project update (`gpk_projects_update` with `expected`):** Apply `title`, `edits`, `append`, `primaryArea`, `taskOrder`, `transition` (with `reason`; closing requires zero open `Tasks`), `materialAppend`, `materialUpdate`, `linksAdd`, and `activitySummary`.
- **Reassign or capture supporting records:**
  - Move a `Task` between a `Project` and standalone (`target: null`) via `gpk_tasks_update` (`project: { target, reason }`).
  - Update `Areas` via `gpk_areas_update`, and persist any surfaced `Source`, `Wiki`, or `Output` outline directly (`gpk_sources_create`, `gpk_wikis_create`, `gpk_outputs_create`).

## Boundaries

- **Grants & concurrency:** Every write requires a persisted grant (`gpk_setup_open` on `unauthorized`). On `conflict`, re-read, show the diff, and confirm before retrying.
- **Outcome integrity:** Never mark outcomes/`KRs` met without evidence, and never close a `Project` while open `Tasks` remain.
