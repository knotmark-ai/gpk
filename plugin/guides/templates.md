# GPK templates

Concise role blueprints for domain **0.4**. Editable templates live natively in the Knowledge Backend (e.g., Craft's `Templates` gallery) with bundled fallbacks so humans and Agents share one blueprint. `{{slots}}` are authoring prompts, never a rigid parser grammar.

## 1. Role Blueprints

| Role | Bundled Fallback | Representation & Intended Use |
|---|---|---|
| **Area** | [Area](../assets/templates/area.md) | Propositional outline of `Vision & Responsibilities`, `Current Context`, and staged `Strategy & Current Focus` |
| **Project** | [Project](../assets/templates/project.md) | `Objective` + `1–3` observable `KRs`, native `Plan & Actions` Tasks, `Context & Constraints`, and dated `Results & Review` |
| **Task** | [Task](../assets/templates/task.md) | Optional inline bullet fragment for completion criteria, blocker, or factual result (`""` when title suffices) |
| **Source** | [Source](../assets/templates/source.md) | Metadata + 1-sentence core takeaway + `2–3` level Propositional Outline & narrow evidence table |
| **Wiki** | [Wiki](../assets/templates/wiki.md) | Self-contained definition/formula + `2–3` level Propositional Outline & narrow comparison tables with nearby `block://` citations |
| **Output** | [Output](../assets/templates/output.md) | Deliverable Artifact Outline & Ledger (external locator, purpose, producers, structural/storyboard/decision outline, metrics table, reuse takeaways; full prose compiled only on explicit request) |
| **Daily Note** | [Daily Note](../assets/templates/daily-note.md) | Daily `Focus` tasks, `Today's Ingestions` bullets, and `Today's Progress` bullets |
| **Ingest Plan** *(local `.gpk`)* | [Ingest Plan](../assets/templates/ingest-plan.md) | List-based plan & audit log in chat (small) or `<controlRoot>/ingest/<YYYY-MM-DD-slug>.md` (batch); never installed in the backend |

- **End-to-end exemplars:** Consult the interconnected [sample GPK workspace](../assets/samples/README.md).

## 2. Live Template Resolution & Language Discipline

- **Decoupled state:** Lifecycle state, `Primary Area`, `Project` ownership, and `Task` dates live in container placement, native properties, or leading metadata lines—never body headings—so users can freely rename, translate, or customize template sections.
- **Resolution priority for new records:**
  1. **Explicit structure** requested by the user in the current turn.
  2. **Customized backend template** (`customTemplates.<role>` piggybacked on `gpk_<entity>_get` / `gpk_status`, preserving user headings, `<callout>` blocks, and dividers).
  3. **Bundled fallback** (`../assets/templates/<role>.md`) when `settings.templates.<role>` is `null`, unmodified from current/legacy defaults, or deleted/emptied in the backend (disclosed in `Result.limits`).
- **Proportionate authoring:** Follow [conventions.md](../knowledge/conventions.md) (`metadataLanguage` vs. `contentLanguage` and Propositional Outlines). Omit optional sections (`Context & Constraints`, `Limits & Open Questions`, `Results & Review`, `Review Notes`) until real facts exist; never pad with disclaimers or Agent search logs.

## 3. Role-Specific Drafting Rules

- **Area:** State `Vision`, continuing `Responsibilities` (with explicit scope boundaries so subtopics stay `Wikis`), or both; record `Current Context` (baseline + shared capacity) and staged `Strategy & Current Focus` as concise outline propositions without duplicating Task queues. Never infer active `Project` commitments from an `Area` alone.
- **Project:** State `1` clear `Objective` (`1–2` sentences) and `1–3` observable outcome `KRs` (no filler In-scope/Out-of-scope boilerplate on small slices). Pass accepted actions via `initialTasks` / `gpk_tasks_create` (never duplicated as `☐` prose), and omit `Results & Review` on creation.
- **Task:** Keep action titles crisp (`content: ""` when self-explanatory); add brief bullets only for non-obvious criteria, waiting blockers, links, or factual outcomes. Unaccepted ideas in `Area`/`Project` prose use `☐`.
- **Source:** Capture origin metadata, strip URL tracking params, write `1` core takeaway sentence, and organize mechanisms/claims/numbers as a `2–3` level Propositional Outline + narrow `4–6` column table. Disclose coverage only when partial/multimodal, and attribute retellings accurately.
- **Wiki:** Follow [Wiki criteria](../knowledge/domain-model.md#wiki) and [naming & formulation conventions](../knowledge/conventions.md#2-wiki-entry-naming--self-contained-formulation)—canonical noun-phrase title, opening definition/formula, `2–3` level Propositional Outline + narrow comparison tables with nearby `block://` citations, and explicit `Limits & Open Questions` (see [KV Cache & PagedAttention](../assets/samples/wikis/kv-cache-and-paged-attention.md) and [Transformer Architecture & Self-Attention](../assets/samples/wikis/transformer-architecture.md)).
- **Output:** Default to a **Structured Artifact Outline & Ledger**—record intended use, producing `Project`/`Task`, external artifact link/path (video, slide deck, repo/script, PR, published doc), `2–3` level structural/storyboard/decision outline + key metrics table, and delivery/reuse lessons. Compile full narrative prose only when explicitly asked (or when GPK itself is the requested full-text host).

## 4. Final Hygiene Check

- Keep `{{slots}}` visible only when asked for a blank template; otherwise replace used slots, strip unused optional headings and HTML comments, never linkify unverified titles, and mutate existing records via `edits` / `append` rather than re-rendering from scratch.
