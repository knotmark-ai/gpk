# GPK Domain Model

Domain model **0.4** · Current runtime support lives in repository `README.md#current-support`.

- **Scope & authority:** Authoritative English specification of GPK (Goals · Projects · Knowledge) entities, relationships, operations, and invariants. Summarized in the [Chinese companion](domain-model.zh-CN.md); verified by `docs/conformance-scenarios.md`.
- **Initial integration:** Codex, Claude Code, and Antigravity connected to Craft via GPK's shared local MCP service ([28 MCP tools](../guides/mcp.md)), using [six native backend templates](../guides/templates.md) (`Task` is an inline fragment) with zero proprietary editor or shadow mirror database.

## Representation and relationships

| Entity | Domain Meaning | Default Body Representation | Lifecycle |
| --- | --- | --- | --- |
| **Area** | Continuing `Vision` and/or `Responsibilities`, circumstances, and multi-stage strategy | `2–3` level Propositional Outline (`Vision & Responsibilities`, `Current Context`, `Strategy`) | `active` / `inactive` |
| **Project** | Bounded intended change with `Objective`, outcome `KRs`, ordered `Tasks`, and review | Metadata + `Objective` & `KR` outline + native `Tasks` + `Context` / `Results` bullets | `planned` / `active` / `paused` / `completed` / `canceled` |
| **Task** | Concrete accepted action with completion criteria and factual result | Concise action line + optional inline bullet fragment | `todo` / `doing` / `waiting` / `done` / `canceled` |
| **Source** | Retained work or evidence with traceable origin and verified access scope | Metadata + 1-sentence takeaway + Propositional Outline & narrow evidence table | None |
| **Wiki** | Maintained, citation-backed synthesis of an independently useful subject | Opening definition/formula + Propositional Outline & narrow comparison tables (`block://` citations) | None |
| **Output** | Deliverable artifact retained for use, delivery, communication, decisions, or operation | **Artifact Outline & Ledger** (external locator, purpose, producers, structural/storyboard/decision outline, metrics table, takeaways; full narrative prose compiled only on explicit request) | No universal lifecycle |

- **Propositional Outlines & minimal schema:**
  - Author domain content as scannable Propositional Outlines (`1 bullet = 1 self-contained proposition` + metric + boundary/citation) and narrow `4–6` column comparison tables rather than multi-paragraph prose walls.
  - Add machine structure **only** for deterministic consumers (identity recovery, state transitions, `Task` date queries, capability/revision checks, verification); never impose universal timestamps, scores, or relation arrays across all entities.
- **No extraneous entity types:**
  - `Objective` & `KRs` live inside `Project`; direction lives inside `Area`; actions are `Projects` or `Tasks`.
  - People, companies, products, overviews, and indexes are ordinary `Wiki` entries—no separate `Goal`, `Stage`, `Review`, `Ingest`, `Context`, `Completion`, or `Recurrence` entity exists.
  - `Inbox` and `Daily Notes` are capture/working surfaces; `Focus` and `Full Plan` are views; `Archive` changes presentation; `Backup` holds recovery/legacy material.
- **Cardinality & link semantics:**
  - `Project` $\rightarrow$ exactly `1` primary `Area` (optional links to other `Areas`, including `inactive` ones); never duplicate a `Project` across physical `Area` folders.
  - `Task` $\rightarrow$ at most `1` primary `Project` (standalone `Tasks` need neither `Project` nor `Area`).
  - `Source`–`Wiki`, `Wiki`–`Wiki`, and `Project`–`Source`/`Wiki` are many-to-many via prose and `block://` links (no `previous_project`, phase number, or dependency DAG schema; `Project` links imply neither shared ownership nor prerequisites).
- **Tags vs. authoritative System Metadata:**
  - **User Tags** serve user classification; **System Metadata** encodes type/state (`#gpk/project/active`, folder placement, native properties, or checkboxes).
  - Each adapter chooses **one** authoritative representation per state (never competing plain-text `Status` + system tag copies) and discloses query coverage honestly without requiring backend tag-depth filtering.

## Area

- **Role & granularity:** Independently readable, user-editable document holding continuing `Vision` (aspirations), `Responsibilities` (standards, bottom lines, scope boundaries), `Current Context`, staged `Strategy`, and review notes:
  - Size `Areas` around **independent investment decisions and recurring review questions**—never exhaustive taxonomies or 1 `Area` per product/subtopic (pure topics belong in `Wikis` or User Tags).
  - Creating, splitting, or merging `Areas` requires scoped authorization; retaining a `Source` never requires creating an `Area` first.
- **Lifecycle semantics (`active` vs. `inactive`):**
  - `active`: participates in proactive reviews and new action framing.
  - `inactive`: stops proactive review/action generation while remaining readable, searchable, and linkable; deactivation neither pauses existing `Projects` nor drops links.
- **Operations:** `create`, `read`, `update`, `activate`, `deactivate`, `review`, `link`/`unlink`.

## Project

- **Core outline elements:** Short title + compact leading metadata (`Primary Area`, horizon), followed by:
  - **`Objective` & outcome `KRs`:** Meaningful change sought and `1–3` observable outcome `KRs` (never activity/reading counts, separate `KR` lifecycles, or mandatory confidence scores; checkbox completion $\neq$ `KR` attainment).
  - **`Plan & Actions`:** Single ordered list of accepted `Tasks` (optional milestone subheadings; never duplicate next-action checklists).
  - **`Context & Constraints` / Process Materials / `Results & Review`:** Placed after actions as needed; single-project research, trade-offs, and drafts live in `Project` process `materials` (native child pages where supported, or inline sections/linked docs).
- **Sizing & first-principles framing:**
  - Target **1–2 weeks** where practical (discuss splitting beyond ~1 month), weighing active effort, **shared capacity**, and outcome-evidence latency separately—never creating a `Project` from a bare date or mirroring a `Source` table of contents.
  - Research is an ordinary `Task` or process material unless its own bounded `Objective` warrants an ordinary `Project` (no special `Discovery` subtype).
- **Lifecycle, activation & continuity:**
  - `planned` (intended work, zero execution commitment) $\leftrightarrow$ `active` (explicit commitment verified against `Objective`, initial `KRs`, prerequisites, priorities, and **shared capacity** across all `active` Projects; never allocate the same capacity twice).
  - `paused`: started work temporarily halted (resuming re-checks readiness and shared capacity).
  - **No auto-activation:** Reaching a date or finishing a predecessor prompts review, never automatic activation. If `doing`/`done` `Tasks` appear under a `planned` `Project`, preserve them and surface the discrepancy (never erase work, silently activate, or bulk-mark `waiting`).
  - **History & successors:** Preserve real actions/decisions without backdating activation; a successor `Project` may pick a different primary `Area` and link its predecessor without rewriting prior history.
  - **Closure (`completed` / `canceled`):** Assesses `KRs` and explicitly resolves every open `Task` first (never auto-completing leftover `Tasks` or auto-activating a successor).
- **Operations:** `initialize`, `create`, `read`, `update`, `activate`, `review`/`replan`, `pause`, `resume`, `complete`, `cancel`, `split`, `link`/`unlink`.

## Task

| Status | Domain Meaning |
| --- | --- |
| `todo` | Accepted action awaiting execution |
| `doing` | Action currently underway |
| `waiting` | Blocked on an explicit unresolved external response or condition stated in prose |
| `done` | Completion criteria verified met |
| `canceled` | Action no longer intended |

- **Captures & Daily Notes:**
  - Raw ideas/reminders enter `Inbox` or `Daily Notes` (`capture` is not a `Task` state) and clarify non-exclusively into a `Task`, `Project`, `Source`, `Wiki`, or discard without inventing fake `Objectives`, `Areas`, or dates.
  - `Daily Notes` log what actually happened that day (`Project` progress, `Task` outcomes, ingested `Sources`, decisions, and standalone activities), linking GPK records when present.
- **Single planned-attention `time`:**
  - Represents planned execution (`todo`), continuation (`doing`), or follow-up check (`waiting`); postponing updates `time` without inventing `deferred`/`captured`/`waiting_for` states, and follow-up dates alone never clear a `waiting` blocker.
  - Keep undated `Tasks` discoverable, and state fixed external deadlines explicitly in prose.
- **Results & authoritative external links:**
  - Keep concise action titles; put review/execution targets in the description using verified URLs or native refs (a repo homepage or unclickable path never substitutes for the artifact under review; keep active drafts in their authoritative external workspace/branch rather than copying full bodies into GPK).
  - Brief results stay on the `Task`; durable insights route to `Project`/`Area`, `Source`, `Wiki`, or `Output` without a separate `Task Completion` entity.
- **Operations:** `create`, `read`, `update`, `start`, `stop`, `wait`, `resume`, `reschedule`, `complete`, `cancel`, `reopen`, `record result`, `link`/`unlink`.

## Source

- **Role & scope:** Retains an external or first-hand work/evidence item (paper, book, repo, video, dataset, meeting note, session transcript) with origin metadata, canonical locator/attachment, accessed coverage, 1-sentence takeaway, and a Propositional Outline + narrow evidence table (no lifecycle or preparation-depth enum; disclose partial/unavailable access honestly).
- **Primary-work identity & provenance:**
  - **Anchor on primary works:** When a thread, repost, translation, Q&A, video reaction, or newsletter primarily introduces or reacts to an accessible primary work, create the `Source` **only for the primary work**, logging discovery provenance and notable wrapper commentary as sub-bullets in the `Daily Note`.
  - **Independent secondary works:** Create a separate `Source` for commentary only when it offers original methodology, empirical data, or multi-work synthesis—or when explicitly requested by the user. Do not recursively import entire bibliographies.
  - **Honest attribution:** Resolving an original work's identity never implies it was read; summaries derived from a retelling stay attributed to the actual accessed input, preserving version differences and disagreements.
  - **Multi-purpose reuse:** One `Source` may drive `Tasks`, `Project` decisions, and multiple `Wiki` updates simultaneously while remaining intact; resumable processing state lives in local User Control checkpoints.
- **Operations:** `register`, `read`, `update metadata`, `summarize`/`orient`, `resolve identity`, `prepare`, `relate Sources`, `consolidate variants`/`duplicates`, `link`/`unlink`, `use in ingest`.

## Wiki

- **Qualification & naming:** Maintains an evidence-backed synthesis of a subject worth looking up, citing, or evolving independently:
  - **Canonical noun-phrase title:** Standard English term for international technical/scientific concepts (with localized translations/aliases in sentence 1 when content is non-English) or native canonical name for localized concepts—never a single-Source thesis or action phrase.
  - **Self-contained opening + Propositional Outline:** Open with a clear definition and formula/mechanism so readers need no specialist shorthand, followed by `2–3` level propositional trees and narrow `4–6` column comparison tables.
- **Granularity & maintenance (`Ingest` & `Lint`):**
  - Keep sub-facets (tools, selection criteria, caveats) inside their parent `Wiki` until evidence and standalone lookup value justify splitting (leaving a summary + `block://` link in the parent and preserving inbound refs). One solid `Source` can suffice; bare link lists or mentioned terms do not.
  - **Synthesis, not append-only dumps:** Integrate new evidence by revising affected propositions, tables, and scope bounds—placing `block://` citations beside claims, separating support/contradiction/inference/single-party claims/user observations, and noting that richer `Wiki` text never proves personal user mastery.
- **Operations:** `create`, `read`/`query`, `revise`, `ingest`, `link`/`unlink`, `split`, `merge`, `rename`, `supersede`, `check knowledge health`.

## Output

- **Artifact Outline & Ledger by default:** Retains an intentional deliverable (video, presentation, report, benchmark/script, architecture design, decision memo) produced by a `Task`, `Project`, both, or standalone work—independent of draft/final status, `Project` closure, or publication (no universal lifecycle enum; routine `Tasks` need no `Output`, and working drafts stay in `Project` `materials`).
- **Two-stage authority boundary:**
  - **External authoritative medium (default Stage 1):** Keep one authoritative artifact body in its native external workspace (video project, slide deck, git repo/script, published doc) and store in GPK `Output` its **verified locator, intended use/audience, producing `Project`/`Task`, `2–3` level structural/storyboard/decision outline + key metrics table, and delivery/reuse takeaways**—never a stale duplicated prose body.
  - **Explicit full-text compilation (Stage 2):** Compile full narrative prose from GPK's propositional outlines only when the user explicitly requests a compiled full-text deliverable (publishing/deploying externally remains a separate authorized action).
- **Operations:** `create`, `read`, `update`, `link`/`unlink`, `archive`, `restore`.

## Operations and state effects

Every implemented operation documents five contract elements (as behavioral guarantees, not stored entity fields):

| Contract Part | Required Guarantee |
| --- | --- |
| **Input** | Operation, target/scope, intended content/mutation, and relevant current facts |
| **Preconditions** | Identity/state, capability, persisted grant authorization, and `expected` revision |
| **Effect** | Exact content, state, order/`time`, or link mutations, and preserved invariants |
| **Result** | Affected `Ref`s, `verified` read-back status, and `limits` / `coverage` |
| **Failure & Recovery** | Whether partial effects landed, uncertainty signals, and idempotent next step |

- **Authorization vs. validation:** Deterministic checks verify structural facts and narrow container grants; Skills judge semantic quality (`Objective` clarity, `KR` evidence). Multi-step restructurings compose verified calls without assuming cross-record backend transactions.

| Target | Operation | Domain Effect & Preconditions |
| --- | --- | --- |
| **Area** | `create` / `activate` / `deactivate` | Set explicit `active` or `inactive` participation in proactive review/planning |
| **Project** | `initialize` / `create` | New $\rightarrow$ `planned`, or `active` with explicit commitment + shared-capacity check (`paused`/`completed`/`canceled` allowed **only** with historical `origin` + known/unknown date, never as a live decision) |
| **Project** | `activate` / `pause` / `resume` | `planned` $\rightarrow$ `active` and `active` $\leftrightarrow$ `paused` after readiness & shared-capacity check |
| **Project** | `update` / `review` / `replan` | Revise outline, `KRs`, `taskOrder`, or `Area` with reasons; zero auto-activation or history rewriting |
| **Project** | `complete` / `cancel` | Transition to `completed` (`active`/`paused`) or `canceled` (`planned`/`active`/`paused`) only after assessing outcomes and resolving **all** open `Tasks` |
| **Task** | `create` | New $\rightarrow$ `todo` (`done`/`canceled` allowed **only** for historical records with `origin` + known/unknown date) |
| **Task** | `start` / `stop` / `wait` / `resume` | `todo` $\leftrightarrow$ `doing`; `todo`/`doing` $\rightarrow$ `waiting` (with explicit blocker) $\rightarrow$ `todo` on resolution |
| **Task** | `complete` / `cancel` / `reopen` | `todo`/`doing`/`waiting` $\rightarrow$ `done`/`canceled` (retaining results; never auto-closes `Project`); `done`/`canceled` $\rightarrow$ `todo` |
| **Task** | `reschedule` | Update or clear single `time` without altering `Task` or `Project` state |
| **Source / Wiki / Output** | Content & link ops | Create/revise Propositional Outlines, tables, `folder`, and links; no universal state machine |
| **Any record** | `archive` / `restore` | Presentation change only, preserving canonical identity and state |

## Focus, review and recurrence

- **`Focus` inclusion rules:**
  - Selects a small shortlist (`1` top pick + `1–2` alternatives) from fresh `Tasks`, parent `Project` states, task order, and known constraints.
  - **Excludes** all `Tasks` under `planned`, `paused`, `completed`, or `canceled` `Projects` regardless of date; standalone `Tasks` qualify on their own state.
  - Keeps `overdue`, `doing`, and undated `Tasks` retrievable; separates `waiting` follow-ups from executable actions; never forces context questionnaires or guesses unseen time/energy/device.
  - **Coverage honesty:** Reading search hits verifies only those hits—complete review inventories require full-population traversal or explicit `partial` coverage disclosure (`Full Plan`, `Upcoming`, `Waiting`, and `Unscheduled` remain views).

| Review Cadence | Primary Exception Scope |
| --- | --- |
| **Daily** | Unclarified `Inbox` captures, `overdue`/`today`/`doing` executable `Tasks`, `waiting` follow-ups, state discrepancies |
| **Weekly** | `KR` outcome evidence vs. completed `Tasks`, `active`/`planned`/`paused` portfolio signals, **shared capacity**, next commitments |
| **Monthly** | `active` `Area` alignment (`Vision`, `Responsibilities`, strategy) and **`Wiki` Lint** (contradictions, stale/ungrounded claims, splits/merges) |
| **Ad hoc** | New evidence, external delays, constraint shifts, or predecessor completion (preserving fixed external commitments) |

- **Recurrence:** Cadence descriptions do not imply background schedulers; recurring/habit automation is optional and reported `unsupported` unless implemented without hidden entities.

## Store ownership and current facts

| Boundary | Owner & Contract | Owns | Never Owns |
| --- | --- | --- | --- |
| **Knowledge Backend** | `KnowledgeBackendPort` (`src/domain/`, e.g., Craft) | Workspace folders, editable native `Templates` (with bundled fallbacks), the 6 domain entities, `Captures`, `Links`, and identity mappings | Settings, permission grants, or hidden workflow checkpoints |
| **User Control** | `UserControlPort` (`src/domain/`, explicit local `.gpk` root) | Named `Settings` (`metadataLanguage`, `contentLanguage`, backend layout, template bindings, session policy), container `grants`, and per-workspace local `checkpoints` | Duplicate `Task`/`Source` databases, shadow mirrors, or personal-profile DBs (personal background lives in an optional `Wiki`; capacity lives in `Areas`/`Projects`) |
| **Host Harness** | Claude Code / Codex / Antigravity | Skill/Hook loading, MCP transport, question panels, credential storage, and external source tools | Redefined GPK domain semantics or unverified authoritative Agent memory |

- **Single control authority & live read-back:**
  - Onboarding requires verified resource setup + Settings read-back (no standalone `completed` flag; service-backed control deferred until mobile; note-backed control excluded from MVP). One `.gpk` control authority applies per instance without silent fallback.
  - Always read fresh facts before mutating, treat direct user edits in Craft as first-class truth, constrain grants to GPK's bound containers and non-destructive ops, and disclose `native` / `emulated` / `degraded` / `unsupported` capability modes honestly.

## Preservation, migration and acceptance

- **Identity & conflict preservation:** Maintain stable addressability across renames, moves, `Project` splits, `Source` consolidations, and `Wiki` splits/merges; detect checkbox/metadata conflicts rather than overwriting user edits, and **always read back before retrying** an uncertain/transport-failed write so records are never duplicated.
- **`Archive`, `Backup` & `Deletion`:**
  - `Archive` changes presentation only (no mandatory top-level `Archive` folder); `Backup` is non-active recovery storage (`Inbox` for ambiguous new captures; `Backup`/`Unsorted` for ambiguous legacy imports).
  - `Deletion` is an explicit, authorized CRUD capability (omitted from Agent MCP tools)—never a lifecycle state, archive alias, or silent cascade over child `Tasks`/evidence.
- **Migration & portability acceptance:**
  - Inspect actual prose/media content (not filenames alone), log all source-to-destination dispositions and exceptions in reviewable local `.gpk/ingest/` audit files, verify balanced counts and references, and never treat copies/summaries as authority to delete originals.
  - Validate harness portability, live backend conformance (`docs/conformance-scenarios.md`), and packaging checks independently; current verified support lives solely in `README.md#current-support`.
