# Explicit Deep-Research & Drill-Down Ingest

Operational procedure for `gpk-ingest` when the user **explicitly requests deep research, claim verification, or multi-option comparison** into GPK. Plan confirmation follows [ingest-plan.md](../knowledge/ingest-plan.md) and [templates/ingest-plan.md](../assets/templates/ingest-plan.md); entity authoring follows [domain-model.md](../knowledge/domain-model.md), [templates.md](templates.md), and [conventions.md](../knowledge/conventions.md).

## 0. Strict Explicit-Intent Trigger Boundary

- **Activate only on explicit research or expansion intent:** Run this guide only when the user explicitly asks to:
  - Research a topic from scratch into GPK;
  - Fact-check or audit contested claims/benchmarks in supplied material; or
  - Expand supplied material with cross-source comparisons or ecosystem alternatives.
- **Never trigger on routine single-item saves:** When the user shares a URL, paper, book, repo, or folder simply to summarize and retain, stay on the direct `gpk-ingest` path without broad web search. Never prompt the user to install external research plugins or configure third-party API keys.

## 1. Anchor on GPK Context & Hard Constraints (`0` or `≤ 1` Clarification)

- **Read GPK context first (in parallel):** Call `gpk_status`, `gpk_areas_get`, `gpk_projects_get` (`{ "states": ["active", "planned"] }`), `gpk_wikis_get`, and `gpk_sources_get`:
  - **Decision constraints:** Extract hardware/memory ceilings, licensing, stack rules, budget/TCO bounds, and active `KRs` from matching `Areas` and `Projects`.
  - **Known baseline:** Extract retained facts from existing `Wikis` and `Sources` so external retrieval targets real gaps rather than basic definitions.
- **Minimal upfront friction:** Start immediately (`0` stops) when scope and constraints are clear; ask **at most `1` concise clarification** (plain text if open-ended, or host question panel if concrete) only when the comparison boundary is ambiguous.

## 2. Harness-First Retrieval, Subagent Isolation & Leaf-Source Drill-Down

- **Tool priority (keyless-safe):**
  1. **Mounted domain/research MCPs & visible host Skills** (literature/citation MCPs, internal doc MCPs, or an already-installed research Skill);
  2. **Mounted general search/fetch MCPs**;
  3. **Native host web search/fetch** (`search_web`, `WebSearch`, `WebFetch`) + local **`gh` CLI** (source code, issues, PRs, releases, lockfiles).
- **Subagent context isolation (`> 3` external sources):** Dispatch `1–2` read-only subagents with a bounded **Research Brief** (*question*, *GPK Area/Project constraints*, *known Wiki/Source baseline*, *required propositional findings*) so raw scrapes stay out of the main `gpk-ingest` context.
- **Leaf-source drill-down (never stop at landing pages or top `README`s):**
  - **Code & systems:** Concrete implementation files, architecture/security/quota subpages, `LICENSE`, benchmark scripts, and frontline reports (GitHub Issues/Discussions, HN, Reddit).
  - **Papers & science:** Experimental setups, ablation tables, sample bounds, and replication caveats.
  - **Products & business:** Live pricing/rate cards, fulfillment terms, compliance docs, and primary disclosures.

## 3. Epistemic Hygiene (Protecting Long-Term `Wiki` Quality)

| Evidence Tier | Required Attribution & Handling |
|---|---|
| **Verified primary proof** | Reproducible code, official specs, primary measurements—cite directly with tested version/environment scope |
| **Single-party claims** | Vendor or author self-reported benchmarks—label explicitly as single-party disclosures, never settled `Wiki` fact |
| **Practitioner signals** | Community threads/issues—separate observed failure symptoms from informal user root-cause guesses |

- **Scope & bridging assumptions:** Pair pivotal conclusions with the exact environment tested and the assumption required for that result to hold under the user's `Project`/`Area` constraints.
- **Exact math vs. scenario intervals:** Compute deterministic formulas from hard parameters directly; when weights are assumed, report **rounded conservative / base / optimistic intervals** + top sensitivity driver (never false single-point precision).
- **Honest circuit-breaker:** If an undisclosed metric remains missing after `≥ 2` independent channels, stop blind searching, state the unknown explicitly, and flag any **decision-flipping unknown** whose adverse value would reverse a choice.

## 4. Two-Stage Delivery via One `Ingest Plan` Gate

Synthesize findings into one list-based [Ingest Plan](../assets/templates/ingest-plan.md) (in chat when `≤ 5` GPK doc changes and `≤ 10` items; `<controlRoot>/ingest/<YYYY-MM-DD-slug>.md` when larger) and confirm **once** before writing:

- **Selective `Sources` (`2–6` primary works, zero search dumps):** Persist `Sources/<subfolder>` Propositional Outlines **only** for decisive primary works (landmark papers, canonical specs, audited repos); keep minor supporting URLs (rate cards, issue threads) as inline `https://` links in the `Wiki` or `Project` material.
- **Propositional & comparative `Wikis`:** Author `1–3` canonical `Wikis` as `2–3` level Propositional Outlines + narrow `4–6` column comparison tables citing `block://` `Sources`.
- **Actionable `Project` / `Output` / `Task` connection:** Route scoped option trade-offs to `Project` process `materials` or a decision-outline `Output` (compiling a full narrative report only if explicitly requested), and propose verification `Tasks` only for user-selected decision-flipping unknowns.
