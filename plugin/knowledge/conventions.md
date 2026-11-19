# Authoring, Metadata & Interaction Conventions

Shared cross-workflow rules for GPK Skills. Entity semantics live in the [domain model](domain-model.md); structural slots and live template resolution live in [GPK templates](../guides/templates.md); tool execution and recovery live in the [MCP guide](../guides/mcp.md).

## 1. Two-Layer Language Discipline (`metadataLanguage` vs. `contentLanguage`)

Every `gpk_<entity>_get` call and `gpk_status` returns `preferences` (`metadataLanguage`, `contentLanguage`, `instructions`) plus any `customTemplates`. Separate structural metadata from authored content unless `customTemplates.<role>` specifies otherwise:

| Layer | Setting | Governed Elements | Rules & Examples |
|---|---|---|---|
| **System Tokens** | Always English | Schema keys, lifecycle enums, system tags | `active`, `planned`, `todo`, `#gpk/task/doing` never localize |
| **Structural Metadata** | `preferences.metadataLanguage` (`"en"` \| `"zh-CN"`) | Subfolder names (`folder`), `#topic-tag`s, field/locator labels, fixed template headings | Reuse existing subfolders first; otherwise `"Books"`/`"Papers"`/`"Courses"`/`"Articles"`/`"Repos"` (`"en"`) vs. `"书籍"`/`"论文"`/`"课程"`/`"文章"`/`"代码库"` (`"zh-CN"`; `Sessions`/`会话` is owned by `gpk_sessions_apply`). `#transformers #kv-cache` in `"en"`. Fixed labels/headings: `Status`, `Primary Area`, `[Paper](https://...)`, `## Links`, `## Limits & Open Questions`, `## Vision & Responsibilities`, `## Objective & Outcomes`, `## Plan & Actions`, etc. |
| **Authored Content** | `preferences.contentLanguage` (or chat language when `null`) | Propositional outline bullets, tables, link contexts, custom domain `##` headings | Match `contentLanguage` when set; if `null` and user sent only a bare URL/path/command, match the dominant language of existing GPK records read in that turn. Keep original work titles, verbatim quotes, code, and user edits intact |

## 2. Wiki Entry Naming & Self-Contained Formulation

- **Canonical noun-phrase title:** Name a `Wiki` after the reusable concept, metric, algorithm, mechanism, system, or subject—never an essay thesis or action phrase paraphrasing one `Source`.
- **Primary title language:** Use the **standard English term** as `title` for international technical/scientific concepts (stating localized translations and aliases in the opening sentence when content is in another language); keep native canonical names for localized concepts.
- **Definition & formulation first:** Open with a `1–2` sentence self-contained definition plus explicit formula, units, or core mechanism before `[Source Title](block://...)`-cited setups, empirical results, and scope limits.

## 3. Propositional Outline & `Output` Artifact Ledger

GPK records (`Area`, `Project`, `Source`, `Wiki`, and default `Output`) optimize for fast human scanning and high-precision Agent reasoning across records—never multi-paragraph narrative prose walls:

- **Propositional Outline structure (`2–3` levels, `2` spaces per indent level):**
  - **One bullet = one self-contained proposition:** `- **Mechanism / Dimension**: causal claim, verified number/formula, and applicability boundary [Source](block://...)` (never vague topic labels like `- Performance notes`, and never `300+` word prose paragraphs).
  - **Bounded depth:** Keep nested lists within `2–3` outline levels (`0..2` indentation levels under a `##` heading) so causal hierarchy stays scannable.
  - **Narrow comparison tables (`4–6` columns):** Use compact Markdown tables for multi-option comparisons, benchmarks, and parameter trade-offs instead of prose enumerations.
- **`Output` as Structured Artifact Outline & Ledger (Two-Stage Boundary):**
  - **Stage 1 — Default `Output` (Artifact Outline & Ledger):** When the deliverable's final medium lives outside GPK (a video, slide deck, codebase/script, PR, or published post), `Output` records its **external locator/status, intended use & audience, producing `Project`/`Task`, structured outline** (e.g., video act/storyboard outline, talk spine, architecture decision outline, key metrics table), and **post-delivery/reuse takeaways**—never a stale full-text copy.
  - **Stage 2 — Explicit Full-Text Compilation:** Compile full narrative prose (into an external deliverable or an `Output` body when GPK is the sole host) **only when the user explicitly requests a full-text report/script/draft**, treating the `Output`/`Wiki`/`Source` propositional outlines as a strict factual blueprint (zero ungrounded filler).

## 4. Link Schemes & Task Checkboxes

- **Internal vs. chat record links:**
  - Inside Craft record bodies (`content`, `edits`, `append`): always use `block://<id>`.
  - In user-facing chat replies when Craft is active: always format links as `craftdocs://open?spaceId=<ref.scope>&blockId=<ref.id>` (never raw `block://`).
- **Native checkboxes:** Only Task tools (`gpk_tasks_*` or `initialTasks` on `gpk_projects_create`) create native `- [ ]` task blocks; quote checklists in other record prose with `☐` / `☑`.

## 5. Results First & Grounded User Choices

- **Substantive output before prompts:** Print the complete digest, plan summary, or review exception findings (with clickable links) **before** asking any question or opening a selection panel.
- **Never fabricate user goals:** Saving a `Source` never implies a `Project`, and improving a `Wiki` never proves personal mastery. When no `Area`/`Project` matches and goals are unstated, ask **one concise plain-text question** instead of inventing multiple-choice goals.
- **Built-in question panel for grounded options:** Once choices rest on **real GPK records** or **user-stated directions**, invoke the host's selection panel (`request_user_input` / `request_user_input_async` in Codex, `AskUserQuestion` in Claude Code, `ask_question` in Antigravity), ordering proactive action options before passive reference-only options.
