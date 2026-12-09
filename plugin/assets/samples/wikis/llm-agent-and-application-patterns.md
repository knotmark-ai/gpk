# LLM Agent & Application Architecture Patterns

Production LLM applications align **orchestration complexity** and **serving infrastructure** with task predictability, latency ceilings, and objective verification ([Building Effective Agents](../sources/anthropic-building-effective-agents.md), [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)): start with a single augmented call, use deterministic code workflows when steps are known, and escalate to autonomous multi-turn loops only when step trajectories depend on live environment feedback.

## Choosing the Right Orchestration Tier

| Tier | Best Fit | Cost & Failure Profile | Reference Pattern |
|---|---|---|---|
| **Single Augmented Call** | Grounded lookup, extraction, single tool call | Lowest latency/cost; simplest evals | Retrieval + MCP schema ([Building Effective Agents](../sources/anthropic-building-effective-agents.md)) |
| **Deterministic Workflows** | Known sequence (**Chaining**), input classes (**Routing**), orthogonal checks (**Parallelization**), rubric loops (**Evaluator-Optimizer**) | Predictable cost and isolated failures via code gates | Direct API composition ([Building Effective Agents](../sources/anthropic-building-effective-agents.md)) |
| **Orchestrator-Workers** | Input-dependent fan-out (multi-file edits, multi-source research) | Dynamic planning bounded by explicit merge step | Repo edits & deep-research fan-out ([Building Effective Agents](../sources/anthropic-building-effective-agents.md)) |
| **Autonomous Agent Loop** | Unpredictable step count verified against sandboxed ground truth (tests, OS/browser state) | Highest token cost & compounding-error risk; requires step caps, checkpoints, sandboxes | SWE-bench Verified, sandboxed agents ([Building Effective Agents](../sources/anthropic-building-effective-agents.md), [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)) |

## Agent-Computer Interface (ACI) & Persistent Wiki Memory

- **Engineer ACI tools with HCI rigor** ([Building Effective Agents](../sources/anthropic-building-effective-agents.md)):
  - **Zero formatting tax**: Prefer natural Markdown / exact block edits over line-counted diffs or JSON-escaped code strings.
  - **Poka-yoke schemas**: Enforce structural invariants (e.g., **absolute filepaths** eliminate `cd`-induced path bugs) and include boundary examples in parameter docstrings.
- **Pair raw search with curated Wikis** ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)):
  - Transcript search surfaces episodic snippets, whereas maintained subject `Wikis` compound cross-session mechanisms, expose contradictions, and rely on optimistic concurrency guards to prevent silent overwrites.

## Production Serving, RAG & Observability Stack

| Layer | Local / Edge Baseline | High-Throughput Production Stack |
|---|---|---|
| **Inference & KV Cache** | `llama.cpp` (GGUF) or `Ollama` on single-node CPU / Apple Silicon ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)) | `vLLM` + `PagedAttention` non-contiguous KV paging ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)) |
| **Retrieval (RAG)** | `LlamaIndex` over local corpora | `Milvus` vector search, reranking, or `GraphRAG` for multi-hop relations ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)) |
| **Tooling & Tracing** | Direct LLM API + `FastMCP` servers | `Langfuse` request/eval tracing + sandboxed execution ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md), [Building Effective Agents](../sources/anthropic-building-effective-agents.md)) |

## Limits & Open Questions

- **Framework opacity vs. debuggability**: Heavy orchestration SDKs speed initial demos but mask raw prompts, retries, and failure causes in production ([Building Effective Agents](../sources/anthropic-building-effective-agents.md)).
- **Multi-agent Wiki contention**: Concurrent writers mutating shared knowledge bases risk lost updates without revision checks (`expected` version) and salience filtering ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)).

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Governing Area whose Stage 2 focus applies these agentic patterns
- [Building Effective Agents](../sources/anthropic-building-effective-agents.md) — Primary source for workflow vs. agent taxonomy and poka-yoke ACI rules
- [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md) — Concrete `vLLM`, `LlamaIndex`, `FastMCP`, and `Langfuse` implementation stack
