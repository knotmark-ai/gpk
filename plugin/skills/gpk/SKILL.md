---
name: gpk
description: Use for GPK method questions, record lookup, triaging early/unshaped ideas into the right GPK level (Area, Project, Todo or Source), standalone daily activity logging, or general GPK routing.
---

# GPK

## References (Load on Demand)

- **Core protocols:** [MCP guide](../../guides/mcp.md) and [conventions](../../knowledge/conventions.md)
- **Routing table:** [routing policy](../../rules/routing.md)
- **Method & workspace diagnosis (JIT):** Load [domain model](../../knowledge/domain-model.md) only for methodology/entity questions, and [bootstrap assessment](../../guides/bootstrap.md) only for read-only workspace audits.

## Direct Actions

- **Readiness & record lookup:**
  - Call matching `gpk_*_get` tools directly, or `gpk_status` for setup, preferences, grants, capabilities, and templates.
  - Route to `gpk-setup` whenever `onboarding` is `"required"`.
- **Triage unshaped ideas:**
  - Check current `Areas` and `Projects` (`gpk_areas_get`, `gpk_projects_get`).
  - If the user's goal is unclear, ask concisely in plain text what outcome they want.
  - Once intent is clear, use the host's **built-in question panel** (never fabricating goals) to pick the right granularity:
    - Continuing **`Area` + bounded `Project`** $\rightarrow$ `gpk-plan`
    - Single **`Task` / Todo** $\rightarrow$ `gpk-work`
    - Exploratory **`Source` / research** $\rightarrow$ `gpk-ingest`
- **Standalone daily activity:**
  - Record completed one-off work requiring no `Project` or `Task` mutation via `gpk_daily_record`.

## Workflow Routing

| Intent | Target Skill |
|---|---|
| Onboarding, credentials, workspace folders, preferences, templates | `gpk-setup` |
| Goal interrogation, `Area` strategy, bounded `Project` design, `Task` ordering | `gpk-plan` |
| Daily `Focus`, Todo creation/triage, `Task` state/date updates, `Output` outlines, `Project` closure | `gpk-work` |
| External material/folder/vault/chat/commit/session digestion, explicit deep research into GPK, `.gpk/ingest/` plans | `gpk-ingest` |
| Daily operational, weekly outcome/capacity, monthly `Area`/`Wiki`-lint reviews, ad-hoc replanning | `gpk-review` |

## Boundaries

- **Fail-closed integrity:** Never bypass GPK with unguarded provider or file writes, and never fabricate records, Settings, or mutation receipts.
