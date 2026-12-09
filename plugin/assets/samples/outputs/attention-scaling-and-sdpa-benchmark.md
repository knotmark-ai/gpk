# Attention Scaling & SDPA Empirical Benchmark

- **Artifact**: Local PyTorch benchmark script & raw CSV runs (`bench_mps_sdpa.py`, `Apple M5 Pro`, `macOS 26.5.2 arm64`, `Python 3.12.13`, `PyTorch 2.15.0`, `device=mps`)
- **Purpose & Audience**: Empirical engineering ledger grounding context-length memory budgets, normalization choice, and non-CUDA `SDPA` kernel assumptions
- **Produced by**: [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) (verifying `KR 1` and `KR 2` against [Attention Is All You Need](../sources/attention-is-all-you-need.md) and [Karpathy nanoGPT](../sources/karpathy-nanogpt.md))

## 1. Variance Stabilization, Causal Isolation & Pre-Norm Gradient Flow

Setup: unit-variance $(Q, K, V)$ tensors ($B=4, H=8, T=128$, uniform entropy ceiling $\ln 128 = 4.852$ nats) and a 12-layer causal stack ($d_{\text{model}}=256, H=8$) at initialization without warmup:

| $d_k$ | Unscaled Score Std | Scaled Score Std | Unscaled Max Weight / Entropy | Scaled ($1/\sqrt{d_k}$) Max Weight / Entropy |
|---|---|---|---|---|
| `64` | `7.99` | `1.00` | `0.7634` / `0.683` nats | `0.0678` / `4.368` nats |
| `512` | `22.63` | `1.00` | `0.9221` / `0.199` nats | `0.0691` / `4.365` nats |

- **Softmax saturation**: Unscaled logit std grows as $\sqrt{d_k}$, collapsing initial distributions into near-one-hot spikes (`0.9221` max weight at $d_k=512$); $1/\sqrt{d_k}$ holds std at `1.00` and entropy near `~4.37` nats across head widths.
- **Causal parity & zero future leakage**: Manual `tril` $-\infty$ masking and `F.scaled_dot_product_attention(..., is_causal=True)` match within `3.58e-7` (`fp32`) with exact `0.0` gradient leakage from $t > \text{pos}$.
- **12-layer Pre-Norm vs. Post-Norm**: Without warmup, Post-Norm attenuates bottom-layer gradients (`Layer 0 / Layer 11` `c_attn` norm ratio = `0.741`), whereas Pre-Norm + final `ln_f` preserves an unobstructed residual path (`ratio = 1.445`).

## 2. Quadratic Context Scaling on Apple MPS ($T \in \{128 \dots 4096\}$)

Single-layer forward + backward latency and forward `torch.mps.current_allocated_memory()` delta at $B=4, H=8, d_k=64$ ($d_{\text{model}}=512$):

| Seq Len $T$ | `fp32` Manual Mem / Time | `fp32` SDPA Mem / Time | `fp16` Manual Mem / Time | `fp16` SDPA Mem / Time |
|---|---|---|---|---|
| `128` | `5.02 MiB` / `0.42 ms` | `5.00 MiB` / `0.25 ms` (`1.66×`) | `2.52 MiB` / `0.27 ms` | `5.50 MiB` / `0.38 ms` (`0.70×`) |
| `512` | `68.25 MiB` / `3.66 ms` | `44.00 MiB` / `3.07 ms` (`1.19×`) | `34.25 MiB` / `1.72 ms` | `46.00 MiB` / `3.55 ms` (`0.49×`) |
| `1024` | `265.00 MiB` / `13.47 ms` | `152.00 MiB` / `11.71 ms` (`1.15×`) | `133.00 MiB` / `7.48 ms` | `156.00 MiB` / `13.21 ms` (`0.57×`) |
| `2048` | `1,044.00 MiB` / `53.84 ms` | `560.00 MiB` / `47.35 ms` (`1.14×`) | `524.00 MiB` / `29.67 ms` | `568.00 MiB` / `51.65 ms` (`0.57×`) |
| `4096` | `4,144.00 MiB` / `218.50 ms` | `2,144.00 MiB` / `189.69 ms` (`1.15×`) | `2,080.00 MiB` / `117.28 ms` | `2,160.00 MiB` / `203.95 ms` (`0.58×`) |

## Takeaways & Reuse

- **Exact $4\times$ quadratic training wall above $T = 512$**:
  - Every $2\times$ sequence doubling multiplies latency (`3.66 → 13.47 → 53.84 → 218.50 ms`) and activation memory by `~4.0×` (`4.05 GiB` in `att` + `probs` at $T=4096$ for `1` naive `fp32` layer).
- **Never equate `F.scaled_dot_product_attention` with CUDA FlashAttention across backends**:
  - On Apple `mps` (`PyTorch 2.15.0`), `SDPA` halves `fp32` memory (`4,144 → 2,144 MiB`) by fusing `att`/`probs`, but still retains an $O(T^2)$ backward buffer.
  - Under `fp16` training (`requires_grad=True`), MPS `SDPA` upcasts internal state to `~fp32` (`2,160 MiB`, `203.95 ms`), running `1.74×` slower than explicit `fp16` matmul (`117.28 ms`); rule folded into [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md).

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Governing Area for foundation-model architecture and systems benchmarks
- [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) — Producing Project whose first two KRs this benchmark verifies
- [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md) — Target Wiki updated with empirical Apple MPS scaling rules
- [Attention Is All You Need](../sources/attention-is-all-you-need.md) — Theoretical $1/\sqrt{d_k}$ scaling and $O(T^2 \cdot d)$ complexity baseline
- [Karpathy nanoGPT](../sources/karpathy-nanogpt.md) — PyTorch Pre-Norm and `CausalSelfAttention` code baseline profiled here
