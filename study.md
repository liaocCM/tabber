# Code Completion Quality Techniques — Research Survey

> Surveyed: 2026-02-28

---

## 1. Two-Turn Validate-and-Correct: Are We the Only Ones?

**Yes, essentially.** No major product (GitHub Copilot, Cursor, Codeium, Tabnine, Supermaven, Amazon Q) uses a second LLM pass at serving time. The industry consensus is that the latency cost is too high for inline completions where <300ms is the target.

The closest production equivalent is **JetBrains' CatBoost classifier** — a 2.5 MB gradient-boosted tree running in 1-2ms that decides to show/hide a completion, but never corrects it.

The academic self-correction literature (ICLR 2025) also warns that LLMs struggle to self-correct without external signals (compiler errors, test results). A pure "look at your own answer again" pass has questionable value for formatting fixes specifically.

**Honest assessment:** our two-turn approach is novel but probably the wrong tool. It adds ~2-3s latency (observed 5s total) when the industry target is under 500ms.

---

## 2. What Major Products Actually Do

### GitHub Copilot
- **Pre-generation logistic regression filter**: 11 features (language, cursor context, recent accept/reject history). Requests below 15% confidence are dropped before hitting the model.
- **Post-generation heuristics**: repetition detection, duplication check against already-typed text.
- **Offline LLM judge**: scores completions on Quality/Relevance/Helpfulness — but only during model development, NOT at serving time.
- Source: https://github.blog/ai-and-ml/github-copilot/the-road-to-better-completions-building-a-faster-smarter-github-copilot-with-a-new-custom-model/

### Cursor
- **Custom sparse model ("Fusion")**: trained specifically for Tab completions, separate from chat models. Predicts edits/diffs, not just next tokens.
- **Speculative decoding**: used for speed (parallel token generation), not for validation.
- Quality comes from training a better model, not a runtime verifier.
- Source: https://cursor.com/blog/tab-update

### JetBrains (closest to a "validation model")
- **CatBoost filter model** (2.5 MB, 1-2ms): decides whether to show or hide a completion. Considers: reference resolution, repetition, similarity to surrounding code, token entropy, typing speed.
- Boosted acceptance rates ~50%, reduced explicit cancellations ~40%.
- Key difference: binary show/hide classifier, never modifies the completion.
- Source: https://blog.jetbrains.com/ai/2025/03/ai-code-completion-less-is-more/

### Sourcegraph Cody
- Post-processing: Levenshtein deduplication, indentation truncation, Tree-sitter syntactic filtering, LLM probability scores, regex filtering.
- Explicitly no second LLM pass. "Users prefer imperfect suggestions over no suggestions."
- Source: https://sourcegraph.com/blog/the-lifecycle-of-a-code-ai-completion

---

## 3. Alternative Techniques — Ranked by Impact vs. Effort

| Technique | Impact | Effort | Notes |
|-----------|--------|--------|-------|
| **Logprob confidence filtering** | High | Low | OpenAI-compatible backends support `logprobs`; near-zero latency cost. Reject completions below threshold before display. |
| **Tree-sitter truncation** | High | Medium | Replace indentation heuristics with AST-aware block boundary detection. Sourcegraph Cody uses Tree-sitter WASM. |
| **Jaccard similarity RAG** | High | Medium | Score cross-file snippets by token overlap instead of recency only. Upgrade `buildCrossFileContext()`. |
| **Request recycling** | Medium | Low | Reuse in-flight requests when cursor moves slightly. Reduces wasted API calls on fast typers. |
| **Predictive prefetching** | Medium | Medium | Start generating next completion as soon as one is accepted. Hides latency. |
| **Smart context windowing** | Medium | Medium | Always include import statements and enclosing function/class signature even if outside the line window. |
| **Multi-candidate reranking (N=2-3)** | Medium | High | Generate 2-3 candidates in parallel, pick best. Coder-Reviewer reranking (Meta ICML 2023) gave +17% accuracy. |
| **Speculative decoding** | High | N/A | Server-side only; transparent for cloud APIs. Recommend vLLM for local model users. |

### Logprob filtering detail
- Average token logprob (or min token logprob) gives a confidence score at zero extra latency.
- OpenAI-compatible APIs: enable via `logprobs: true` in request.
- Claude API: does not expose logprobs. Existing `isLowQuality()` heuristics are the equivalent.

### Tree-sitter detail
- Available as WASM in VS Code extensions.
- Enables: single-line vs multi-line context detection, block boundary truncation, syntax error detection in generated completions.
- Replaces/improves our current `truncateAtIndentBoundary()`.

### Jaccard similarity detail (from Sourcegraph Cody)
- Slide a window over open files, score each window against lines above the cursor by Jaccard similarity.
- Simple, fast, effective. No vector embeddings required.
- Replaces recency-only selection in `buildCrossFileContext()`.

---

## 4. Model Recommendations

### Our current setup
- **Generator**: Claude Sonnet (via claude CLI session)
- **Validator**: Claude Haiku 4.5 (second turn)

### Is Haiku 4.5 the right validator?
**Yes.** Qodo independently selected Haiku 4.5 as a PR reviewer specifically for its **low false-positive rate**, speed (4-5x faster than Sonnet), and cost (~1/3 of Sonnet). It hits the sweet spot for a correction/validation role.

### On OpenAI Codex
The original Codex no longer exists. OpenAI evolved it into the GPT-5/Codex agentic family (chat-only, no FIM endpoint). For FIM-native models:

| Model | HumanEval | FIM Score | License | Notes |
|-------|-----------|-----------|---------|-------|
| **Qwen2.5-Coder 7B** | 88.4% | 95.3% | Apache 2.0 | Best small open-source FIM model |
| **Qwen2.5-Coder 32B** | 92.7% | Excellent | Apache 2.0 | Matches GPT-4o |
| **JetBrains Mellum 4B** | Good | Production-grade | Apache 2.0 | Purpose-built for IDE FIM, multi-file context |
| **DeepSeek-Coder-V2** | 90.2% | Strong | Open | MoE 236B (21B active) |
| **StarCoder2 15B** | 86.4% | Good | Apache 2.0 | Solid mid-size |
| **Codestral 22B** | Strong | Excellent | Non-commercial | Purpose-built FIM; can't use in production |
| Claude Haiku 4.5 | ~Sonnet | N/A (chat) | API | Best API option for validator pass |
| GPT-4o-mini | Good | N/A (chat) | API | Alternative to Haiku; no clear advantage |

**For local/self-hosted users**: recommend Qwen2.5-Coder 7B (best FIM accuracy at small size) or Mellum 4B (smallest, IDE-optimized, Apache 2.0).

### Latency context
Supermaven achieved **250ms total** (vs Copilot 783ms, Cursor 1,883ms) using a custom 300K-token context architecture. Cursor acquired Supermaven for this speed advantage. This sets the bar: **total round-trip under 500ms** for inline completions to feel responsive. A two-pass architecture must stay within this budget.

---

## 5. Bottom Line

The two-turn validate-and-correct approach is architecturally novel but adds too much latency for inline completion use. No production system does it. The highest-ROI path forward:

1. **Disable `validateCompletions` by default** (or remove it) — the latency cost outweighs the quality gain for formatting fixes.
2. **Add logprob confidence filtering** for the OpenAI-compatible backend — free quality gate.
3. **Upgrade to Tree-sitter truncation** — more precise than indentation heuristics.
4. **Improve cross-file RAG** with Jaccard similarity scoring.

If self-correction is still desired, the academically validated approach requires external signals: **run the code, feed compiler errors back, iterate**. That's a different product feature (agentic fix), not inline autocomplete.
