# AI & Foundation Models

- Status: active

## Vision & Responsibilities

- **Vision**: Build first-principles command of foundation-model internals and production agentic architectures to design, debug, and benchmark high-reliability AI systems independently rather than treating models as black boxes.
- **Responsibilities & Scope**:
  - Ground every architectural or tooling claim in primary papers, inspectable codebases, or reproducible local benchmarks.
  - Keep supporting subtopics (linear algebra, PyTorch kernels, RAG retrieval, MCP tool design) as `Wikis` under this `Area` rather than splitting them into separate `Areas`.

## Current Context

- **Role & Baseline**: Systems and product engineer shipping LLM/Agent features in production alongside full-time delivery commitments.
- **Shared Capacity Ceiling**: Side-study and experimentation fit focused evening/weekend blocks on a local Apple M5 Pro (`mps`), ruling out multi-day cluster pretraining runs.

## Strategy & Current Focus

1. **Stage 1 (Active)**: Demystify causal self-attention, normalization placement, and hardware scaling via [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md), compounding durable model rules into [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md).
2. **Stage 2 (Next candidate)**: Apply KV-cache, context-budget, and composable workflow/ACI patterns ([LLM Agent & Application Architecture Patterns](../wikis/llm-agent-and-application-patterns.md)) to a bounded production agent evaluation harness once Stage 1 closes.

## Links

- [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) — Active Stage 1 Project verifying self-attention scaling on local Apple Silicon
- [KV Cache & PagedAttention](../wikis/kv-cache-and-paged-attention.md) — Inference KV-cache memory model and `PagedAttention` mechanics
- [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md) — Core foundation-model architecture and empirical kernel notes
- [LLM Agent & Application Architecture Patterns](../wikis/llm-agent-and-application-patterns.md) — Production workflow, ACI, serving, and observability patterns
- [Attention Is All You Need](../sources/attention-is-all-you-need.md) — Foundational 2017 Transformer paper and complexity baselines
- [Karpathy nanoGPT](../sources/karpathy-nanogpt.md) — Minimal PyTorch GPT-2 pre-norm and SDPA implementation reference
- [Building Effective Agents](../sources/anthropic-building-effective-agents.md) — Anthropic engineering guide on composable workflows and poka-yoke ACI design
- [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md) — Scenario-indexed hands-on LLM serving, RAG, and `FastMCP` curriculum
- [Apple M5 Pro PyTorch MPS SDPA Profiling Session](../sources/session-mps-sdpa-profiling.md) — Verified local Apple `mps` SDPA memory and latency diagnosis
- [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md) — Empirical Apple M5 Pro attention scaling benchmark deliverable
