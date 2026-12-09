# KV Cache & PagedAttention

Autoregressive causal decoders generate one token per step while attending over all prior positions $1 \dots t$ ([Attention Is All You Need](../sources/attention-is-all-you-need.md)). **Key-Value (KV) caching** retains $(K_{1:t-1}, V_{1:t-1})$ across steps so position $t$ projects only the newest token, and **PagedAttention** stores those tensors in fixed-size, non-contiguous physical blocks to eliminate serving memory fragmentation ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)).

## Mathematical Formulation & Memory Sizing

Parameters: $L$ layers, $H$ query heads, $H_{\text{kv}}$ KV heads ($H_{\text{kv}} = H$ for MHA; $H_{\text{kv}} < H$ for GQA/MQA), head width $d_h$, batch $B$, context $T$, dtype bytes $b$ (`2` for `fp16`/`bf16`, `4` for `fp32`):

- **Prefill vs. decode regime shift**:
  - **Uncached generation**: Recomputes full prefix projections every step ($O(T^3 d)$ total attention FLOPs).
  - **Cached prefill**: Processes prompt tokens in parallel ($O(T_{\text{prompt}}^2 \cdot H d_h)$ FLOPs, **compute-bound**).
  - **Cached decode**: Projects only `x[:, [-1], :]` ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)) and scores $q_t K_{1:t}^T / \sqrt{d_h}$ in $O(t \cdot H d_h)$ work, making generation **HBM memory-bandwidth-bound**.
- **Exact KV-cache memory formula**: $\text{Bytes}_{\text{KV}}(B, T) = 2 \cdot L \cdot H_{\text{kv}} \cdot d_h \cdot B \cdot T \cdot b$
  - **GPT-2 `124M` (`fp16`)**: $L=12, H_{\text{kv}}=12, d_h=64, b=2 \implies 36\text{ KiB/token}$ (`~144 MiB` at $B=1, T=4096$).
  - **32-layer `7B` MHA (`fp16`)**: $L=32, H_{\text{kv}}=32, d_h=128, b=2 \implies 512\text{ KiB/token}$ (`2 GiB` per sequence at $T=4096$).

## Contiguous Allocation vs. PagedAttention

| Strategy | Allocation Mechanism | Memory Efficiency & Serving Impact |
|---|---|---|
| **Contiguous pre-allocation** | Reserves contiguous `[B, H_kv, T_max, d_h]` up to `T_max` per request | Simple indexing, but wastes `60–80%` of KV VRAM to internal over-reservation and external fragmentation across variable-length requests ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)) |
| **PagedAttention (`vLLM`)** | Maps logical `16`–`32` token KV blocks via per-sequence **block tables** to non-contiguous physical blocks | Caps internal waste at `< 1` block/sequence, enables copy-on-write prefix sharing, and multiplies concurrent batch throughput ([Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)) |

## Training Autograd Buffers vs. Inference KV Cache

- **Training (`requires_grad=True`, zero KV cache)**: Teacher forcing supplies all tokens simultaneously ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)); memory is dominated instead by $O(T^2)$ attention backward buffers unless tiled recomputation kernels (CUDA FlashAttention) run ([Apple M5 Pro PyTorch MPS SDPA Profiling Session](../sources/session-mps-sdpa-profiling.md), [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md)).
- **Inference (`torch.no_grad()`)**: Fused prefill avoids materializing $T \times T$ scores, leaving linear $\text{Bytes}_{\text{KV}}(B, T)$ capacity and HBM bandwidth as the long-context bottleneck.

## Limits & Open Questions

- **KV bandwidth wall**: Paging fixes allocator waste, but every decode step still reads all active KV blocks unless paired with GQA/MQA ($H_{\text{kv}} \ll H$), `fp8`/`int4` KV quantization, or sliding-window eviction.
- **Unified-memory Apple Silicon trade-offs**: Contiguous vs. paged KV layout under `torch.no_grad()` on Apple `mps` ($T \in \{1024, 4096, 8192\}$) is queued in [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md).

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Governing Area for model internals and inference efficiency
- [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) — Active Project profiling `torch.no_grad()` prefill vs. KV-cache decode
- [Transformer Architecture & Self-Attention](transformer-architecture.md) — Companion Wiki covering causal self-attention and prefill complexity
- [LLM Agent & Application Architecture Patterns](llm-agent-and-application-patterns.md) — Production serving stack integrating `vLLM` PagedAttention
- [Attention Is All You Need](../sources/attention-is-all-you-need.md) — Autoregressive decoder masking and multi-head projection baseline
- [Karpathy nanoGPT](../sources/karpathy-nanogpt.md) — Uncached autoregressive `generate()` baseline motivating KV caching
- [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md) — Module `#5` (`vLLM`) source for block-table KV paging
- [Apple M5 Pro PyTorch MPS SDPA Profiling Session](../sources/session-mps-sdpa-profiling.md) — Unified-memory MPS behavior motivating inference-only KV profiling
- [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md) — Empirical prefill activation memory baseline across $T \in \{128 \dots 4096\}$
