# Attention Is All You Need

- #transformers #self-attention #sequence-modeling #machine-translation
- [arXiv:1706.03762v7](https://arxiv.org/abs/1706.03762) · [PDF](https://arxiv.org/pdf/1706.03762) · [Official Tensor2Tensor Code](https://github.com/tensorflow/tensor2tensor) — Ashish Vaswani et al. (NIPS 2017; arXiv v7 revised 2 Aug 2023)
- **Core Takeaway**: Replaces recurrence and convolutions entirely with scaled dot-product multi-head attention ($O(1)$ sequential ops and signal path length), reaching **28.4 BLEU** (WMT14 EN-DE) and **41.8 BLEU** (EN-FR) in 3.5 days on `8 × P100` GPUs at a fraction of prior ensemble FLOPs.

## Architecture & Core Mechanisms

- **Encoder-decoder stack ($N = 6$ layers each)**:
  - **Configurations**: `base` ($d_{\text{model}} = 512, d_{ff} = 2048, h = 8, d_k = d_v = 64$, `65M` params) and `big` ($d_{\text{model}} = 1024, d_{ff} = 4096, h = 16$, `213M` params).
  - **Normalization & weight tying**: Post-Norm residual sub-layers $\text{LayerNorm}(x + \text{Sublayer}(x))$; input/output embeddings and pre-softmax projection share one weight matrix (embeddings scaled by $\sqrt{d_{\text{model}}}$).
- **Scaled Dot-Product Attention**: $\text{Attention}(Q,K,V) = \text{softmax}\!\left(\frac{QK^T}{\sqrt{d_k}}\right)V$
  - **Variance stabilization**: Unit-variance $q, k$ yield $\text{Var}(q \cdot k) = d_k$; dividing by $\sqrt{d_k}$ prevents softmax saturation and vanishing gradients at large $d_k$, letting dense matmul beat additive attention.
- **Multi-Head Attention ($h$ parallel subspaces, $d_k = d_v = d_{\text{model}}/h$)**:
  - Matches single-head total FLOPs while attending jointly to distinct syntactic/semantic subspaces across encoder self-attention, $-\infty$-masked causal decoder self-attention, and encoder-decoder cross-attention.
- **Sinusoidal positional encoding**:
  - Geometric wavelengths $10000^{2i/d_{\text{model}}}$ allow linear relative-offset representation $PE_{pos+k}$, tying learned embeddings on WMT14 EN-DE dev (`25.8` vs. `25.7` BLEU, Table 3E).

## Per-Layer Complexity & Path Length (Table 1)

Sequence length $n$, dimension $d$, kernel width $k$, restricted window $r$:

| Layer Type | Complexity per Layer | Sequential Operations | Maximum Path Length |
|---|---|---|---|
| Self-Attention | $O(n^2 \cdot d)$ | $O(1)$ | $O(1)$ |
| Recurrent | $O(n \cdot d^2)$ | $O(n)$ | $O(n)$ |
| Convolutional | $O(k \cdot n \cdot d^2)$ | $O(1)$ | $O(\log_k(n))$ dilated / $O(n/k)$ contiguous |
| Self-Attention (restricted) | $O(r \cdot n \cdot d)$ | $O(1)$ | $O(n/r)$ |

## Empirical Benchmarks, Ablations & Boundaries

| Model | WMT14 EN-DE BLEU | WMT14 EN-FR BLEU | Training Cost (FLOPs, EN-DE / EN-FR) | Schedule (`8 × P100`) |
|---|---|---|---|---|
| ConvS2S Ensemble | `26.36` | `41.29` | $7.7 \times 10^{19}$ / $1.2 \times 10^{21}$ | Prior best CNN ensemble |
| GNMT + RL Ensemble | `26.30` | `41.16` | $1.8 \times 10^{20}$ / $1.1 \times 10^{21}$ | Prior best RNN ensemble |
| **Transformer (base)** | **`27.3`** | **`38.1`** | $3.3 \times 10^{18}$ | `100K` steps (~12 h), avg. last 5 ckpts |
| **Transformer (big)** | **`28.4`** | **`41.8`** | $2.3 \times 10^{19}$ | `300K` steps (3.5 d), avg. last 20 ckpts |

- **Ablation sensitivities (`newstest2013` EN-DE dev, Table 3)**:
  - **Head granularity**: Single-head ($h=1, d_k=512$) loses **0.9 BLEU** (`24.9` vs. `25.8`); over-splitting ($h=32, d_k=16$) drops to `25.4`; shrinking $d_k=16$ alone drops to `25.1` (Table 3B).
  - **Regularization & parsing transfer**: Label smoothing ($\epsilon_{ls}=0.1$) worsens perplexity (`4.92` vs. `4.67`) but boosts BLEU (`25.8` vs. `25.3`); 4-layer WSJ constituency parsing reaches **91.3 F1** (WSJ-only) and **92.7 F1** (semi-supervised, Table 4).
- **Regime limits & version note**:
  - Faster per layer than recurrence when $n < d$, but $O(n^2 \cdot d)$ dominates when $n \gg d$.
  - Internal revision discrepancy in `v7`: Abstract and Table 2 report **41.8 BLEU** for `Transformer (big)` EN-FR, while Section 6.1 prose retains `41.0` from an earlier draft.

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Area anchored by this foundational self-attention paper
- [Minimal Transformer Implementation & Profiling](../projects/minimal-transformer-implementation.md) — Project testing Section 3.2 scaling and Table 1 complexity locally
- [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md) — Canonical Wiki synthesizing the paper's equations and ablations
