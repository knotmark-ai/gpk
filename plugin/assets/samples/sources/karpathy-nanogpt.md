# Karpathy nanoGPT

- #transformers #gpt-2 #pytorch #pretraining #flash-attention
- [GitHub Repository](https://github.com/karpathy/nanoGPT) · [model.py](https://github.com/karpathy/nanoGPT/blob/master/model.py) · [train.py](https://github.com/karpathy/nanoGPT/blob/master/train.py) · [bench.py](https://github.com/karpathy/nanoGPT/blob/master/bench.py) — Andrej Karpathy (MIT License; Nov 2025 note directs active work to [nanochat](https://github.com/karpathy/nanochat))
- **Core Takeaway**: ~330-line PyTorch decoder-only GPT-2 reference (`model.py`) + ~336-line DDP loop (`train.py`) that reproduces `GPT-2 124M` on OpenWebText (`~2.85` val loss in ~4 days on `8 × A100 40GB`) with directly inspectable Pre-Norm, SDPA, AdamW, and MFU mechanics.

## Key Implementation Choices (`model.py` & `train.py`)

- **Pre-Norm decoder-only topology**:
  - Drops encoder/cross-attention; places optional-bias `LayerNorm` *before* each sub-layer (`x = x + attn(ln_1(x)); x = x + mlp(ln_2(x))`) plus final `ln_f`, using `nn.GELU()` in the $4 \times n_{\text{embd}}$ MLP.
- **Dual-path causal self-attention**:
  - Batches $(Q, K, V)$ into one `nn.Linear(n_embd, 3 * n_embd)`; dispatches to `F.scaled_dot_product_attention(..., is_causal=True)` on PyTorch $\ge 2.0$, falling back to `(q @ k.transpose(-2, -1)) / sqrt(hs)` with a lower-triangular `tril` $-\infty$ buffer.
- **Weight tying, vocab padding & residual scaling**:
  - Ties `wte.weight = lm_head.weight`, pads vocab `50,257` $\rightarrow$ `50,304` (multiple of `64`), scales residual `c_proj` init by $\mathcal{N}(0, 0.02 / \sqrt{2 \cdot n_{\text{layer}}})$, and runs `lm_head` only on `x[:, [-1], :]` during inference.
- **Optimizer & throughput engineering**:
  - **Rank-split AdamW** ($\beta_1=0.9, \beta_2=0.95$, fused CUDA): `weight_decay=0.1` on $\ge 2\text{D}$ matmul/embedding tensors only; `0.0` on 1D biases and LayerNorm scales.
  - **Execution & MFU**: 2,000-step linear warmup + cosine decay (`6e-4` $\rightarrow$ `6e-5`), `torch.compile()` (`~250 ms` $\rightarrow$ `135 ms/iter`), `uint16` `np.memmap` async H2D batches, final-microstep DDP sync, and PaLM MFU (`6N + 12LHQT` FLOPs/token vs. `312 TFLOPS` A100 `bf16`).

## Reference Configurations & OpenWebText Baselines

| Workload / Checkpoint | Topology | Hardware & Runtime | Reported Val Loss |
|---|---|---|---|
| `shakespeare_char` (GPU) | 6L, 6H, `n_embd=384`, `block_size=256` | `1 × A100` (~3 min) | `1.4697` (char-level quick start) |
| `shakespeare_char` (CPU / MPS) | 4L, 4H, `n_embd=128`, `block_size=64` | CPU (~3 min, `--compile=False`); `mps` `2–3×` faster | `1.88` on CPU (`dropout=0.0`, `2,000` iters) |
| `train_gpt2.py` (from scratch) | 12L, 12H, `n_embd=768`, `block_size=1024` (`124M`) | `8 × A100 40GB` DDP (~4 d, `600K` iters, `491,520` tok/iter) | `~2.85` OpenWebText |
| OpenAI `gpt2` $\rightarrow$ `gpt2-xl` | `124M` / `350M` / `774M` / `1558M` | Zero-shot OpenWebText (`eval_gpt2*.py`) | `3.12` / `2.84` / `2.67` / `2.54` (`124M` finetunes to `~2.85`) |

- **Scope & maintenance boundary**: Archived in Nov 2025 in favor of [nanochat](https://github.com/karpathy/nanochat); uses learned absolute `wpe` (`block_size=1024`), DDP (no FSDP), and emits a benign `torch.compile()` warning on tied embeddings.

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Governing Area for inspectable model implementations
- [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) — Project adapting `nanoGPT`'s Pre-Norm `CausalSelfAttention` block
- [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md) — Wiki compounding GPT-2 Pre-Norm, fused SDPA, and MFU details
