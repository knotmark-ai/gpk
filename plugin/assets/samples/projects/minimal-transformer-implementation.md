# Minimal Transformer Implementation & Profiling

- Status: active
- Primary Area: [AI & Foundation Models](../areas/ai-foundation-models.md)

## Objective & Outcomes

Build verified, code-level intuition for causal self-attention, normalization placement, and quadratic context scaling on local Apple Silicon so production LLM context, latency, and hardware decisions rest on measured numbers.

- **KR 1**: Verify $1/\sqrt{d_k}$ softmax variance stabilization, causal masking equivalence, and 12-layer Pre-Norm vs. Post-Norm gradient propagation in raw PyTorch.
- **KR 2**: Quantify memory and forward-backward latency across $T \in \{128, 512, 1024, 2048, 4096\}$ for manual $T \times T$ attention vs. `F.scaled_dot_product_attention`, recorded in [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md).
- **KR 3**: Measure inference-only (`torch.no_grad()`) prefill vs. KV-cache decode scaling at $T \ge 4096$ and synthesize actionable serving rules into [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md).

## Plan & Actions

<!-- In Craft, Tasks under Plan & Actions are native task blocks created via initialTasks / gpk_tasks_create, not raw Markdown checkboxes in content. -->

- [x] Verify $1/\sqrt{d_k}$ softmax entropy invariance, causal gradient isolation, and 12-layer Pre-Norm vs. Post-Norm gradient ratios
  - Confirmed `0.0` future-token gradient leakage, steady `~4.37` nats entropy across $d_k \in \{64, 512\}$ (vs. `0.683` / `0.199` nats unscaled), and `1.445` vs. `0.741` Layer-0/Layer-11 gradient ratio; logged in [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md).
- [x] Benchmark manual $T \times T$ causal attention vs. PyTorch `F.scaled_dot_product_attention` (`fp32` & `fp16`) across $T \in \{128 \dots 4096\}$ on Apple M5 Pro MPS
  - Verified $4\times$ quadratic scaling above $T=512$ and isolated an MPS `fp16` SDPA backward regression (`203.95 ms` vs. `117.28 ms` manual `fp16` at $T=4096$); logged in [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md).
- [ ] Profile `torch.no_grad()` prefill vs. incremental KV-cache token generation across $T \in \{1024, 4096, 8192\}$ on Apple M5 Pro MPS
  - Compare contiguous KV buffers against block-table paging in [KV Cache & PagedAttention](../wikis/kv-cache-and-paged-attention.md) and Module `#5` (`vLLM`) of [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md).

## Context & Constraints

- **Deliberate non-goals**: Skip multi-day WMT14 ([Attention Is All You Need](../sources/attention-is-all-you-need.md)) and 8×A100 OpenWebText ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)) cluster pretraining runs, since the goal is architectural intuition within evening/weekend local capacity.
- **Role of linked Sources**:
  - [Attention Is All You Need](../sources/attention-is-all-you-need.md): mathematical $1/\sqrt{d_k}$ scaling and Table 1 complexity baseline.
  - [Karpathy nanoGPT](../sources/karpathy-nanogpt.md): ~330-line Pre-Norm + dual-path `CausalSelfAttention` implementation (`model.py`).

## Results & Review

- **2026-11-22 Review**:
  - **Verified KRs**: `KR 1` and `KR 2` completed on Apple M5 Pro (`PyTorch 2.15.0`, `mps`) and captured in [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md).
  - **MPS SDPA backward finding**: Unlike CUDA FlashAttention ($O(T)$ memory), Apple MPS `SDPA` backward still retains $O(T^2)$ buffers (`2,144 MiB` at $T=4096$) and upcasts `fp16` training state (`203.95 ms` vs. `117.28 ms` manual `fp16`).
  - **Scope adjustment**: Refocused the final open `Task` onto `torch.no_grad()` prefill + KV-cache decode, matching inference-bound production workloads.

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Primary Area governing foundation-model internals and agentic system reliability
- [Attention Is All You Need](../sources/attention-is-all-you-need.md) — Mathematical $1/\sqrt{d_k}$ scaling and per-layer complexity baseline
- [Karpathy nanoGPT](../sources/karpathy-nanogpt.md) — Reference ~330-line PyTorch Pre-Norm and dual-path `CausalSelfAttention` implementation
- [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md) — `vLLM` serving module informing KV-cache decode comparison
- [Apple M5 Pro PyTorch MPS SDPA Profiling Session](../sources/session-mps-sdpa-profiling.md) — Local profiling session isolating `mps` `fp16` backward upcasting
- [KV Cache & PagedAttention](../wikis/kv-cache-and-paged-attention.md) — Autoregressive KV-cache sizing and block-table paging notes
- [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md) — Canonical Wiki compounding verified scaling and Pre-Norm findings
- [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md) — Empirical benchmark outline & ledger produced by this Project
