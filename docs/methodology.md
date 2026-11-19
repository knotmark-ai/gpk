# Methodology Synthesis and Design Principles

[简体中文](methodology.zh-CN.md) · Domain baseline: **0.4** · See [current support](../README.md#current-support) for shipped capabilities.

GPK synthesizes seven personal effectiveness and knowledge-management traditions into one portable, Agent-operated operating contract. Rather than importing every framework's lists, folders or note types, GPK adopts only the **behavioral principles that change human or Agent decisions**, expressed over six domain entities ([domain model](../plugin/knowledge/domain-model.md)), five workflow Skills ([workflow design](workflow-design.md)), and target user needs ([requirements](requirements.md)).

## 1. Two Connected Loops, One Minimal Model

Personal work fails in two opposite ways: action tools check off tasks without compounding understanding, while note systems accumulate summaries and links without moving real goals forward. GPK connects two loops over shared capture surfaces (`Inbox` and `Daily Notes`):

1. **Direction and Action Loop:** Continuing `Area` (**Vision** and/or **Responsibilities**, current reality, multi-stage strategy) $\rightarrow$ bounded `Project` (**Objective**, observable **Key Results**, ordered plan) $\rightarrow$ executable `Tasks` and focused choices $\rightarrow$ periodic **Review** of outcomes, capacity and direction.
2. **Evidence and Knowledge Loop:** External or conversational `Source` (anchored on the primary work) $\rightarrow$ proportionate **Prepare** $\rightarrow$ cross-source **Ingest** into living topic `Wikis` $\rightarrow$ application in decisions, `Projects`, personal mastery and intentional `Outputs`.

Not every item traverses the full loop: an administrative errand can become a standalone `Task` without a `Project`, and a `Source` with uncertain immediate fit can remain an unassigned reference discoverable by future planning.

## 2. Method Contribution and Rejection Matrix

| Tradition | Core Question | Adopted in GPK | Deliberately Rejected |
|---|---|---|---|
| **OKR** | What change deserves focus, and what evidence proves it happened? | Define desired change (`Objective`) before actions; evaluate via observable `Key Results` (not activity counts); outcome-driven review | Organizational cascading, rigid quarterly cycles, 0.0–1.0 scoring formulas, separate `Goal` or `KR` entities, forcing chores or life maintenance into OKRs |
| **GTD** | What does an input mean, is it a commitment, and what can move next? | Frictionless capture; explicit clarification; `Project` outcome vs. physical `Next Action`; `waiting` state with prose reason; operational review | Ten mandatory GTD lists as entities, rigid `@context` tag maintenance, guessing unseen user location/energy, exposing the entire backlog as today's list |
| **PARA** | What durable context governs finite projects over time? | `Area` as an independent user-editable document holding `Vision` and/or `Responsibility`, boundaries and strategy; finite `Projects`; `active`/`inactive` Area state | Folder-only PARA hierarchy as domain truth, treating `Area` as a bare topic label, mandatory `Resource` or `Archive` entities |
| **Building a Second Brain (BASB)** | How much effort should a Source receive, and how does it reach use? | `CODE` knowledge-to-action arc; progressive preparation scaled to intended use; reusable intermediate work; broad definition of `Express` (decisions, capability, artifacts) | Pushing every note through four highlight layers, mistaking snippet clippings for complete evidence, equating expression with public publishing |
| **Zettelkasten** | How does new evidence integrate into cumulative thought? | Integration over collection; stable addressability; contextual linking explaining *why* records relate; preserving tension and belief evolution | Folgezettel numbering, one-sentence atomic card explosion, mandatory `Literature Note` / `Permanent Note` split |
| **LLM Wiki** *(Karpathy)* | How can an Agent maintain compounding cross-source knowledge? | Immutable/traceable `Sources` vs. mutable synthesized `Wikis`; topic-level compilation at ingest time; near-claim provenance; periodic knowledge **Lint** | Locking rules to a single client's `AGENTS.md`, overwriting raw Source claims, premature vector-DB infrastructure before search and curated pages fall short |
| **Evergreen Notes, MOC & LYT** | How does a growing knowledge base stay coherent and navigable? | Continuous revision across projects; coherent topic pages acting as their own map; ordinary cross-topic overview `Wikis` when needed | Seedling/budding/evergreen maturity enums, duplicate MOC + topic documents, link-density gamification |

## 3. Direction, Pull, and Knowledge Investment (`Area` vs. `Project` vs. `Tag`)

GPK introduces no separate `Goal` or `Stage` entity because goal language spans two distinct horizons:

- **`Area` holds long-horizon direction and stewardship:**
  - **Vision (Long-term Goal):** where the user wants this domain to go or what capability/state they aim to reach across multiple projects.
  - **Responsibilities & Standards:** ongoing commitments, bottom-line guardrails, and explicit scope boundaries (why subtopics belong inside this `Area` rather than spawning separate `Areas`). Ongoing life or operational domains (health, personal operations, sustaining work and income) can be governed cleanly by responsibilities and guardrails without artificial quantification.
  - **Current Context & Strategy:** real starting baseline, shared capacity constraints, staged strategy (including deliberate non-goals), and active or candidate `Projects`.
- **`Project` holds bounded, finishable change:** one clear `Objective` and initial outcome-oriented `Key Results` (`KRs`), plus ordered `Tasks`.

Together they establish **three levels of attention pull**:
1. **`Project` creates near-term pull:** its `Objective` and `KRs` justify targeted, deeper `Source` preparation, experimentation, and temporary process material.
2. **`Area` creates durable pull:** its `Vision`, `Responsibilities`, and recurring questions explain why a `Source` or `Wiki` topic merits gradual accumulation even when no `Project` is active yet, and guide how new inputs are routed.
3. **`User Tag` (`#topic`) creates zero pull:** tags provide cross-cutting retrieval facets across `Sources`, `Wikis`, and `Projects`, but carry no direction, standard, or commitment.

## 4. Evidence, Compilation, and Human Mastery

GPK separates four knowledge layers without multiplying top-level entities:

- **`Source` (Traceable Evidence):** Anchored on the primary work rather than transient wrapper posts. Preserves origin, version/access scope, and concise structured takeaways; wrapper discovery context belongs in the `Daily Note`.
- **`Wiki` (Reusable Topic Synthesis):** Named after a durable subject, mechanism, domain, or real-world entity—never a single paper or clip stub. Ingest compares new `Sources` against existing `Wikis` to support, qualify, extend, or surface genuine disagreement with nearby citations.
- **`Project` Process Material:** Trade-offs, option matrices, drafts, and rejected alternatives specific to one `Project`'s `Objective` stay inside that `Project` (inline or child pages), keeping `Wikis` project-neutral and `Outputs` clean.
- **`Output` (Intentional Deliverable):** Retained artifacts or external deliverable references produced for real use, decisions, operation, or communication.

**`"The Wiki knows"` vs. `"I know"`:** Delegating summarization and cross-linking to an Agent makes the *knowledge base* understand a topic (`The Wiki knows`), removing manual filing toil. It never proves that *the person* has built the intuition or skill (`I know`). Whenever the user's underlying goal is personal mastery or career capability, `gpk-plan` must schedule human close reading, derivation, or hands-on practice rather than stopping at `Wiki` generation.

## 5. Project Granularity, Readiness, and Shared Capacity

Drawing on goal-setting research (proximal subgoals, progress monitoring, planning fallacy, and adaptive disengagement), GPK sizes `Projects` by one practical rule:

> **As short as practical (commonly 1–2 weeks; discuss splitting beyond roughly 1 month), yet long enough to produce reliable evidence for the Objective.**

Evaluate scope across **three independent dimensions** in natural prose (never mandatory size-class enums):
1. **Focused Effort:** actual active hours required, excluding passive waiting.
2. **Calendar Horizon:** $\text{Active Effort} \div \text{Shared Available Capacity} + \text{External Waiting} + \text{Evidence Latency}$.
3. **Evidence Latency:** elapsed time before an outcome signal becomes trustworthy (e.g. a multi-week habit/health observation vs. a same-week benchmark).

**Creation (`planned`) vs. Commitment (`active`):**
- Multi-stage ambitions keep overall strategy in the `Area` and may optionally pre-create future phases as `planned` `Projects`. Neither creation, target dates, nor predecessor completion activates a `planned` `Project`; its `Tasks` stay outside daily executable `Focus` until deliberate activation.
- **Activation Gate:** Entering `active` requires (a) one clear `Objective`, (b) outcome-oriented initial `KRs` (which may start *provisional* when baselines are uncertain and calibrate during review, but never degrade into reading/activity counts), and (c) realistic fit within **shared capacity across all active Projects** (never allocating the same daily hours twice). Successor `Projects` may choose a different primary `Area` while linking prior evidence without rewriting executed history.

## 6. Three Review Lenses

Periodic and ad-hoc reviews share one inventory (`gpk_review_inventory`) while answering three distinct questions:

| Cadence | Primary Lens | Core Questions |
|---|---|---|
| **Daily** | **Operational Review** *(GTD)* | Are `Inbox` captures clarified, `waiting` conditions followed up, and today's `Focus` choices credible? |
| **Weekly** | **Outcome & Capacity Review** *(OKR + Granularity)* | Did completed `Tasks` actually move `Project` `KRs`? Does combined `active` workload fit shared capacity? Should any `Project` recalibrate, split, pause, activate from `planned`, or stop/disengage? |
| **Monthly** | **Strategic & Knowledge Review** *(PARA + Wiki Lint)* | Are current `Projects` still the highest-leverage path toward each active `Area`'s `Vision` while upholding its `Responsibilities`? Which `Wikis` contain contradictions, stale/weak claims, or matured open questions ready for new research or work? |
