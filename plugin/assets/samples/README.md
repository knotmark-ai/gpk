# Sample GPK Workspace

Self-consistent, interconnected GPK workspace built from genuinely read, parsed, and locally executed materials (zero synthetic placeholders).

- **How to use:** Templates in `../templates/` define blank structural slots; these files demonstrate **Propositional Outlines (`2–3` levels, `1 bullet = 1 self-contained proposition` + narrow `4–6` col tables)**, first-principles goal framing (`Area` $\rightarrow$ bounded `Project` $\rightarrow$ `Source` role), primary-source peeling, multi-source `Wiki` synthesis, **`Output` as an Artifact Outline & Ledger**, and evidence-backed `Review`.
- **JIT loading:** Open only the sample matching the entity or source archetype you are drafting, and adapt prose/custom headings to `preferences.contentLanguage` (or conversation language).

## Workspace Records

- **Area**
  - [AI & Foundation Models](areas/ai-foundation-models.md) — `Vision`, `Responsibilities & Scope` boundaries, `Current Context` (shared capacity ceiling), and staged `Strategy & Current Focus`
- **Project & Tasks**
  - [Minimal Transformer Implementation & Profiling](projects/minimal-transformer-implementation.md) — bounded local engineering slice (`KR 1–3`, native `[x]`/`[ ]` `Tasks`, `Source` role mapping, and `2`-level dated `Results & Review` outline)
- **Sources by Ingest Archetype**
  - **Academic paper:** [Attention Is All You Need](sources/attention-is-all-you-need.md) — `arXiv:1706.03762v7` propositional outline, Table 1 layer-complexity matrix, Table 2 WMT14 BLEU/FLOPs table, and ablations
  - **Open-source code repository:** [Karpathy nanoGPT](sources/karpathy-nanogpt.md) — `model.py` / `train.py` / `bench.py` Pre-Norm, dual-path SDPA, 2D-only AdamW decay, PaLM MFU, and OpenWebText baselines
  - **Technical engineering blog:** [Building Effective Agents](sources/anthropic-building-effective-agents.md) — Anthropic's workflow vs. autonomous agent matrix and *poka-yoke* ACI design rules
  - **Social/video discovery $\rightarrow$ primary course:** [Hands-On LLM Engineering Series](sources/cgft-llm-hands-on-course.md) — peeled from a discovery walkthrough onto `echonoshy/cgft-llm`, logging wrapper commentary in the [Daily Note](daily-notes/2026-11-22.md)
  - **Agent conversation session:** [Apple M5 Pro PyTorch MPS SDPA Profiling Session](sources/session-mps-sdpa-profiling.md) — `torch.mps.current_allocated_memory()` root-cause tree and ruled-out hypotheses
- **Concept & Subject Wikis**
  - [KV Cache & PagedAttention](wikis/kv-cache-and-paged-attention.md) — self-contained KV memory formula + contiguous vs. `PagedAttention` comparison table
  - [Transformer Architecture & Self-Attention](wikis/transformer-architecture.md) — `2`-level causal mechanism outline + 2017 encoder-decoder vs. GPT-2 decoder-only matrix
  - [LLM Agent & Application Architecture Patterns](wikis/llm-agent-and-application-patterns.md) — orchestration tier table, ACI/Wiki memory rules, and local vs. production serving stack
- **Output (Artifact Outline & Ledger)**
  - [Attention Scaling & SDPA Empirical Benchmark](outputs/attention-scaling-and-sdpa-benchmark.md) — structured outline & empirical tables linking to the local PyTorch `2.15.0` Apple M5 Pro benchmark harness (`bench_mps_sdpa.py`), verifying $1/\sqrt{d_k}$ entropy, Pre-Norm gradients, and $T \in \{128 \dots 4096\}$ scaling
- **Daily Note**
  - [2026-11-22 Daily Note](daily-notes/2026-11-22.md) — `Today's Focus`, `Today's Ingestions` (with indented commentary sub-bullet), and `Today's Progress`
