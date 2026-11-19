# Hands-On LLM Engineering Series (echonoshy/cgft-llm)

- #llm-engineering #rag #model-serving #vllm #mcp #agent-memory
- [GitHub Repository](https://github.com/echonoshy/cgft-llm) — `echonoshy` (MIT License; 30+ modular video + Python/Docker tutorial modules)
- **Core Takeaway**: Scenario-indexed LLM engineering curriculum covering quantization, `vLLM` `PagedAttention` serving, RAG, `FastMCP` tool servers, agent memory, and `Langfuse` tracing—best consumed **on demand by target problem** rather than linearly.

## Scenario-to-Module Index

| Engineering Need | Relevant Repository Modules & Stack | Duration & Scope |
|---|---|---|
| **Agent memory & shared Wikis** | *Agent Memory Deep Dive* (5-part breakdown: salience, dreaming error correction, why search needs a Wiki, multi-agent Wiki contention) + *Agent Systems* `#1–#3` | `6–27 min` / episode |
| **Tool calling, MCP & workflows** | Core `#21` (`FastMCP` server/client), `#17` (tool-call internals + `browser-use`), `#9` (email automation), `#14–#15` (`Dify` & RPA) | `13–59 min` |
| **Local quantization & serving** | Core `#3` (`llama.cpp` GGUF), `#4` (`Ollama`), `#5` (`vLLM` & `PagedAttention` KV-cache paging) | `21–47 min` |
| **Document RAG & vector search** | Core `#6` (`LlamaIndex` starter), `#7` (`GraphRAG`), `#18` (`Milvus`), `#19` (high-efficiency RAG) | `21–38 min` |
| **Fine-tuning & observability** | Core `#1–#2` (`LLaMA-Factory` + dataset curation), `#12` (`Label Studio`), `#16` (`DeepSeek-R1`), `#20` (`Langfuse` tracing) | `14–35 min` |
| **Python & container hygiene** | Open-Source `#1–#4` (`uv`, `ruff`, `pre-commit`, `pytest`) + Specials (`Docker` `62:59`, `Gradio` `70:51`) | Standalone environment guides |

- **Access & scope note**: Inspected repository `README.md` (`master` branch) after peeling off a YouTube recommendation thread; each module subdirectory pairs a Markdown runbook with a video walkthrough.

## Links

- [AI & Foundation Models](../areas/ai-foundation-models.md) — Area served by this scenario-indexed LLM engineering curriculum
- [KV Cache & PagedAttention](../wikis/kv-cache-and-paged-attention.md) — Wiki drawing `vLLM` PagedAttention mechanics from Core Module `#5`
- [LLM Agent & Application Architecture Patterns](../wikis/llm-agent-and-application-patterns.md) — Wiki integrating serving, RAG, `FastMCP`, and `Langfuse` stack patterns
- [Transformer Architecture & Self-Attention](../wikis/transformer-architecture.md) — Companion Wiki connecting Transformer internals to serving throughput
