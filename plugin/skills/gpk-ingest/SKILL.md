---
name: gpk-ingest
description: Use for understanding, summarizing and retaining external material (URLs, books, folders, note vaults, chat/commit logs, and Agent conversations) or explicitly requested deep research, claim audits, and comparative surveys into GPK through a unified list-based Ingest Plan—rendered in chat when small or as a single reviewable file in .gpk/ingest/ when larger.
---

# GPK Ingest

## References (Load on Demand)

- **Core protocols:** [MCP guide](../../guides/mcp.md), [conventions](../../knowledge/conventions.md), [Scale-Driven Ingest & Plan model](../../knowledge/ingest-plan.md), [Ingest Plan template](../../assets/templates/ingest-plan.md), and [GPK templates](../../guides/templates.md)
- **Specialized paths (JIT — load only when triggered):**
  - Live Agent session retention $\rightarrow$ [session ingestion](../../guides/session-ingestion.md)
  - Batch / folder / vault `.gpk/ingest/` execution $\rightarrow$ [batch-ingest guide](../../guides/batch-ingest.md)
  - Explicit deep research / claim audit / comparison $\rightarrow$ [deep-research guide](../../guides/deep-research.md)
  - Domain invariants $\rightarrow$ [domain model](../../knowledge/domain-model.md)
  - `Source` few-shot exemplars $\rightarrow$ [Attention Is All You Need](../../assets/samples/sources/attention-is-all-you-need.md) (paper), [Karpathy nanoGPT](../../assets/samples/sources/karpathy-nanogpt.md) (repo), [Building Effective Agents](../../assets/samples/sources/anthropic-building-effective-agents.md) (article), [Hands-On LLM Engineering Series](../../assets/samples/sources/cgft-llm-hands-on-course.md) (course)
  - `Wiki` & `Project` exemplars $\rightarrow$ [KV Cache & PagedAttention](../../assets/samples/wikis/kv-cache-and-paged-attention.md), [Minimal Transformer Implementation & Profiling](../../assets/samples/projects/minimal-transformer-implementation.md)

## 0. Route Special Session & Audit Paths

- **Live Agent conversations** (`Stop`-hook continuation or manual session catch-up): follow [session ingestion](../../guides/session-ingestion.md) (`gpk_sessions_next` + `gpk_sessions_apply`; never `gpk_sources_create`).
- **Inspect past ingest plans / audit logs:** run [inspect-plan.mjs](scripts/inspect-plan.mjs) (`--ingest-root "<controlRoot>/ingest"`, resolving `controlRoot` via `gpk_status`) or read `<controlRoot>/ingest/<YYYY-MM-DD-slug>.md`.
- **Resume an annotated `.gpk/ingest/<YYYY-MM-DD-slug>.md` plan:** re-read disk state first via [inspect-plan.mjs](scripts/inspect-plan.mjs) (`--plan "<controlRoot>/ingest/<YYYY-MM-DD-slug>.md"`) and execute Sections 2–3 of [batch-ingest.md](../../guides/batch-ingest.md).

## 1. Read Input & GPK Context (Read-Only, Zero Backend Writes)

1. **Probe the input by shape:**
   - **Single URL, paper, book, or post:**
     - Read the primary material first; account for full scope on multi-article channels or chapter-by-chapter book requests.
     - **Primary-source anchoring:** When a thread, video, Q&A, or newsletter reacts to an accessible primary work (paper, repo, official doc, course, book), read **both**, create the `Source` **only for the primary work**, and route wrapper commentary into `activitySummary` sub-bullets for the Daily Note (unless the user explicitly asks to keep the commentary as a `Source`).
   - **Explicit deep research, claim audit, or comparative survey:**
     - Trigger **only on explicit user intent** to research, verify contested claims, or compare options beyond supplied material (never on routine saves).
     - Load [deep-research.md](../../guides/deep-research.md), trace claims to primary leaf sources (fanning out read-only subagents when `> 3` sources), and propose `2–6` primary `Sources` + comparative `Wikis` in the Ingest Plan.
   - **Recurring chats, commits, or watched folders:**
     - Read watermark `gpk_checkpoints` (`ingest/<kind>/<scope>`), exclude processed items, and cluster messages/commits into coherent topic/Project/day units (never 1 `Source` per message/commit).
   - **Local folders (`$HOME/Downloads`, PDF dirs) or `1..N` vaults (Obsidian, Craft/Notion exports):**
     - Ask once upfront whether overlapping origins should join a **multi-origin unified scan**.
     - Run [scan-origins.mjs](scripts/scan-origins.mjs) into `<controlRoot>/ingest/.scan/<YYYY-MM-DD-slug>` and fan out read-only subagents across `shards/*.json` to read 100% of substantive prose.
2. **Read GPK context in parallel:**
   - Call `gpk_status` (`controlRoot`, `preferences`, `customTemplates`, `uploads`) and query relevant `Areas`, `Projects`, `Wikis`, and `Sources`.

## 2. Present the List-Based Ingest Plan & Confirm

Render every interactive plan in `preferences.contentLanguage` (or conversation language) using pure nested/numbered lists per [ingest-plan.md](../../assets/templates/ingest-plan.md) **before** mutating GPK:

| Scale | Threshold | Delivery & Confirmation |
|---|---|---|
| **Small Task** | `≤ 5` GPK doc changes and `≤ 10` scanned items | Render compact plan in chat (overview + propositional digest + `§1` if ambiguous + `§2 Target GPK Changes`); confirm via built-in question panel (**Execute this plan** / **Save Source only** / **Adjust scope…**) |
| **Batch Task** | `> 5` GPK doc changes or `> 10` scanned items | Write `<controlRoot>/ingest/<YYYY-MM-DD-slug>.md` (`§1`–`§4`, `3.1 Suggested Discards` first, `#### Review Notes` per section) + `.scan/<slug>/baseline.json`; verify `accounting.balanced === true` via [inspect-plan.mjs](scripts/inspect-plan.mjs), post 4-line summary + `file://` link, and wait for user annotations |

- **No fabricated goals:** If no existing `Area`/`Project` matches and user goals are unstated, propose standalone `Source`/`Wiki` retention vs. framing a `Project`/`Area` via `gpk-plan`.

## 3. Execute Approved Plan as Propositional Outlines

- **Propositional Outline authoring:** Draft `Source` and `Wiki` bodies per [GPK templates](../../guides/templates.md) and [conventions](../../knowledge/conventions.md) as **`2–3` level Propositional Outlines + narrow `4–6` column comparison tables** (`1 bullet = 1 self-contained proposition` + metric + boundary/citation, zero narrative prose walls). Load `gpk-plan` rules if creating/revising `Areas`/`Projects`, and `gpk-work` rules if creating/advancing `Tasks`.
- **Small in-chat runs:** Execute approved `Source` / `Wiki` / `Link` / `Task` writes, record discovery provenance in today's `Daily Note`, advance any watermark checkpoint, and return clickable `craftdocs://` links.
- **File-based batch runs:** Follow Section 3 of [batch-ingest.md](../../guides/batch-ingest.md) (`recordInDaily: false` on historical `Sources`), advance slice/watermark checkpoints, and write `§5 Execution Summary` + `Record Ledger` (`Status: completed`) into the plan file.

## Boundaries

- **Grants & recovery:** Every write requires a persisted grant (`gpk_setup_open` on `unauthorized`). Inspect `affected` and `completedSteps` before retrying `partial` or `conflict` errors, and never fabricate URLs, access scope, user goals, or citations.
