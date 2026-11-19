# Apple M5 Pro PyTorch MPS SDPA Profiling Session

- #pytorch #mps #flash-attention #profiling #apple-silicon
- Retained from local Agent profiling session (`Apple M5 Pro`, `macOS 26.5.2 arm64`, `Python 3.12.13`, `PyTorch 2.15.0`) under [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md)
- **Core Takeaway**: Under `fp16` training (`requires_grad=True`, $T=4096$), PyTorch `2.15.0` Apple `mps` `F.scaled_dot_product_attention` runs **1.74× slower** than manual `tril`-masked matmul (`203.95 ms` vs. `117.28 ms`) because it retains `~fp32`-sized $O(T^2)$ backward state (`2,160 MiB`) rather than CUDA FlashAttention's tiled $O(T)$ recomputation.

## Verified Findings & Root Cause

- **Observed precision asymmetry ($B=4, H=8, d_k=64, T=4096$)**:
  - **`fp32` training**: `SDPA` beats manual attention (`189.69 ms` vs. `218.50 ms`) and halves forward memory (`4,144 → 2,144 MiB`).
  - **`fp16` training**: Manual attention halves cleanly (`2,080 MiB`, `117.28 ms`), while `SDPA` regresses to `2,160 MiB` and `203.95 ms` (`0.58×` speedup).
- **Root cause (`torch.mps.current_allocated_memory()`)**:
  - Manual `fp32` stores two $B \times H \times T \times T$ autograd buffers (`att` + `probs` = $2 \times 2,048 = 4,096\text{ MiB}$).
  - Apple `mps` `SDPA` backward still allocates one $O(T^2)$ buffer (`44 → 152 → 560 → 2,144 MiB` across $T \in \{512 \dots 4096\}$) and keeps `fp16` backward state at `fp32` width (`2,160 MiB`) plus cast overhead.
- **Ruled-out hypotheses**:
  - **Missing warmup / sync barriers**: Excluded via 4 burn-in passes and bracketed `torch.mps.synchronize()` calls.
  - **Numerical divergence**: Excluded via direct tensor parity (`3.58e-7` max abs diff in `fp32`; `0.0` future-token gradient leakage).
- **Downstream decision**: Refocused the remaining `Task` of [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) onto inference-only `torch.no_grad()` prefill + KV-cache decode.

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Governing Area for empirical accelerator behavior
- [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) — Project whose remaining Task was refocused by this profiling session
- [Attention Scaling & SDPA Empirical Benchmark](../outputs/attention-scaling-and-sdpa-benchmark.md) — Benchmark Output recording the verified `mps` memory and latency tables
- [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md) — Wiki updated with non-CUDA `SDPA` backward scaling caveats
