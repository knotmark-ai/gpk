# Transformer Architecture & Self-Attention

The **Transformer** replaces recurrence and convolutions with **scaled dot-product multi-head self-attention** and **position-wise feed-forward networks**, linking any two sequence positions in $O(1)$ sequential steps ([Attention Is All You Need](../sources/attention-is-all-you-need.md)). It underpins both encoder-decoder transduction and modern causal decoder-only LLMs ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)) wherever parallel training and global context interaction outweigh $O(n^2)$ sequence cost.

## Core Design Principles

- **$O(1)$ dependency path & dense training parallelism**:
  - Recurrent stacks require $O(n)$ sequential steps/path length, and convolutions require $O(n/k)$ or $O(\log_k n)$ layers; full self-attention links all token pairs in `1` layer via dense matmuls ([Attention Is All You Need](../sources/attention-is-all-you-need.md)).
- **$1/\sqrt{d_k}$ variance stabilization & fused SDPA dispatch**:
  - $\text{softmax}(QK^T / \sqrt{d_k})V$ holds dot-product std at `1.00` (entropy `~4.37` nats across $d_k \in \{64, 512\}$ vs. `0.199` nats unscaled at $d_k=512$) ([Attention Is All You Need](../sources/attention-is-all-you-need.md), [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md)).
  - Modern PyTorch batches $(Q, K, V)$ into one `3 * n_embd` projection and calls `F.scaled_dot_product_attention(..., is_causal=True)` to leverage fused FlashAttention kernels where supported ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)).
- **Multi-head subspace projections ($h$ heads, $d_k = d_v = d_{\text{model}}/h$)**:
  - Matches single-head FLOPs while capturing distinct syntactic/semantic relations; dropping to $h=1$ loses `0.9` BLEU, while over-splitting ($h=32, d_k=16$) degrades key matching ([Attention Is All You Need](../sources/attention-is-all-you-need.md)).

## Evolution: 2017 Encoder-Decoder vs. GPT-2 Decoder-Only Stack

| Dimension | 2017 Encoder-Decoder ([Attention Is All You Need](../sources/attention-is-all-you-need.md)) | GPT-2 Decoder-Only ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)) |
|---|---|---|
| **Topology** | 6 encoder + 6 decoder layers + cross-attention | Homogeneous causal decoder blocks (`12`–`48` layers) |
| **LayerNorm** | **Post-Norm**: $\text{LayerNorm}(x + \text{Sublayer}(x))$ (`0.741` L0/L11 grad ratio without warmup) | **Pre-Norm**: $x + \text{Sublayer}(\text{LayerNorm}(x))$ + final `ln_f` (`1.445` L0/L11 grad ratio) |
| **FFN & biases** | $4\times$ ReLU with linear biases | $4\times$ GELU; `bias=False` preferred for speed/simplicity |
| **Positional encoding** | Fixed sinusoidal ($10000^{2i/d_{\text{model}}}$) | Learned absolute `wpe` (`block_size=1024`) |
| **Embeddings & init** | Shared embeddings/pre-softmax scaled by $\sqrt{d_{\text{model}}}$ | Tied `wte`/`lm_head`, `c_proj` init $0.02/\sqrt{2L}$, vocab padded `50257` $\rightarrow$ `50304`, last-token inference `lm_head` |
| **Optimizer** | `4000`-step inverse-sqrt warmup, Adam $\beta_2=0.98$, label smoothing `0.1` | `2000`-step linear warmup + cosine decay, AdamW $\beta_2=0.95$ (`weight_decay=0.1` on $\ge 2\text{D}$ tensors only) |

## Sequence Operator Trade-Off Matrix

| Operator | Per-Layer FLOPs | Sequential Ops | Max Path | Favorable Regime |
|---|---|---|---|---|
| **Full Self-Attention** | $O(n^2 \cdot d)$ | $O(1)$ | $O(1)$ | $n \lesssim d$ or moderate context where global interaction & MFU (`6N + 12LHQT` FLOPs/tok) dominate ([Attention Is All You Need](../sources/attention-is-all-you-need.md), [Karpathy nanoGPT](../sources/karpathy-nanogpt.md)) |
| **Restricted Attention ($r$)** | $O(r \cdot n \cdot d)$ | $O(1)$ | $O(n/r)$ | Long sequences ($n \gg d$) exceeding quadratic compute budgets ([Attention Is All You Need](../sources/attention-is-all-you-need.md)) |
| **Recurrent (LSTM/GRU)** | $O(n \cdot d^2)$ | $O(n)$ | $O(n)$ | Constant-state streaming when $n \gg d$ without parallel training needs |
| **Convolutional ($k$)** | $O(k \cdot n \cdot d^2)$ | $O(1)$ | $O(\log_k n)$ / $O(n/k)$ | Local motif extraction with bounded per-layer receptive fields |

## Limits & Open Questions

- **Quadratic FLOPs & non-CUDA `SDPA` backward traps**:
  - Attention arithmetic (`12LHQT` FLOPs/token) grows as $O(n^2)$ even under CUDA FlashAttention ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)).
  - On Apple `mps` (`PyTorch 2.15.0`), `SDPA` backward still allocates $O(T^2)$ state (`2,144 MiB` at $T=4096$) and upcasts `fp16` training (`203.95 ms` vs. `117.28 ms` manual `fp16`) ([Apple M5 Pro PyTorch MPS SDPA Profiling Session](../sources/session-mps-sdpa-profiling.md), [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md)).
  - Concurrent serving requires block-paged KV caches ([KV Cache & PagedAttention](kv-cache-and-paged-attention.md), [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md)).
- **Position extrapolation ceiling**: Learned `wpe` hard-caps context at `block_size`, motivating RoPE/ALiBi relative encodings ([Karpathy nanoGPT](../sources/karpathy-nanogpt.md)).

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Governing Area for foundation-model architecture mastery
- [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) — Project empirically validating these attention and Pre-Norm properties
- [Attention Is All You Need](../sources/attention-is-all-you-need.md) — Primary 2017 paper establishing scaled dot-product multi-head attention
- [Karpathy nanoGPT](../sources/karpathy-nanogpt.md) — Reference GPT-2 decoder-only Pre-Norm and fused SDPA implementation
- [Hands-On LLM Engineering Series](../sources/cgft-llm-hands-on-course.md) — Serving curriculum connecting Transformer attention to paged KV caches
- [Apple M5 Pro PyTorch MPS SDPA Profiling Session](../sources/session-mps-sdpa-profiling.md) — Session diagnosing non-CUDA `mps` SDPA backward memory behavior
- [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md) — Empirical Apple M5 Pro benchmark grounding the scaling section
