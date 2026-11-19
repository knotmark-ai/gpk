# Building Effective Agents

- #agents #llm-workflows #tool-use #agent-computer-interface #mcp
- [Anthropic Engineering Post](https://www.anthropic.com/engineering/building-effective-agents) · [Workflow Cookbook](https://platform.claude.com/cookbook/patterns-agents-basic-workflows) · [Claude Managed Agents Follow-Up](https://www.anthropic.com/engineering/managed-agents) — Erik S. and Barry Zhang, Anthropic (Published Dec 19, 2024)
- **Core Takeaway**: Reliable production LLM systems avoid heavy framework layers in favor of **simple, composable patterns**—starting with a single retrieval/tool-augmented call, stepping up to code-orchestrated **workflows**, and reserving autonomous multi-turn **agents** for unpredictable horizons with verifiable ground truth.

## Architectural Taxonomy: Workflows vs. Autonomous Agents

Foundation primitive: an **Augmented LLM** (retrieval, MCP tools, memory), branched into deterministic **workflows** vs. LLM-directed **agents**:

| Pattern | Control Flow | When to Use | Production Examples |
|---|---|---|---|
| **Augmented LLM** | Single call + retrieval/tools/memory | Default baseline before adding multi-step latency/cost | Grounded Q&A, single-step tool lookup |
| **Prompt chaining** | Sequential LLM steps + programmatic gates | Clean ordered stages trading latency for accuracy | Outline $\rightarrow$ rubric check $\rightarrow$ full draft |
| **Routing** | Classifier dispatches to specialized prompt/model/tools | Distinct categories interfere inside one monolithic prompt | Support triage; Haiku 4.5 vs. Sonnet 4.5 routing |
| **Parallelization** | **Sectioning** (subtasks) or **Voting** (consensus) in code | Parallel latency reduction or multi-run confidence | Parallel guardrails; vulnerability voting |
| **Orchestrator-workers** | Central LLM dynamically plans, delegates, and merges | Subtask count/shape depends on input at runtime | Multi-file repo edits; multi-source research |
| **Evaluator-optimizer** | Generator + critic iterative loop | Explicit rubric exists and critique measurably lifts quality | Literary translation; iterative search audits |
| **Autonomous agent** | Open-ended tool loop + environment feedback & step caps | Unpredictable multi-turn tasks with sandboxed ground truth | SWE-bench Verified; Computer Use |

## Framework Caution & Agent-Computer Interface (ACI) Design

- **Prefer raw APIs over opaque frameworks**: SDKs speed initial wiring but hide prompts/responses during production debugging; adopt abstractions only when every layer is transparent.
- **Apply HCI rigor to ACI tool schemas (Appendix 2 — higher leverage on SWE-bench than system prompts)**:
  - **Eliminate formatting tax**: Avoid pre-counted unified-diff line numbers or JSON-escaped multiline code when natural Markdown or whole-block edits work losslessly.
  - **Give reasoning room & junior-dev clarity**: Allow thinking before structured commits, and document clear examples, edge cases, and inter-tool boundaries.
  - **Poka-yoke arguments**: Make common failure modes structurally impossible (e.g., requiring **absolute filepaths** eliminated relative-path errors after `cd`).

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Area whose Stage 2 agent evaluation plan builds on these workflow rules
- [LLM Agent & Application Architecture Patterns](../wikis/llm-agent-and-application-patterns.md) — Wiki synthesizing composable workflows and ACI tool-design principles
