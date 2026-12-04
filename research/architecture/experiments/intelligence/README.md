# Intelligence benchmarks (chapter 06)

December 3, 2026. Labelled Koinos judgment tasks and the scripts that produced the **[Measured]** results in [chapter 06](../../06-INTELLIGENCE-AND-DECISION-MODELS.md) §6–§8. Research artefacts only. None of this is product code.

By your direction of December 3, 2026, Koinos does not run models locally. The hosted runs are the evaluation of record. The local runs completed before that direction are kept as baselines only.

## Contents

| Path | What it is |
| --- | --- |
| [data/DATASET-SPEC.md](data/DATASET-SPEC.md) | Task definitions, label meanings, JSONL schema and annotation rules |
| `data/t1_activation.jsonl` … `t6_routing.jsonl` | 719 labelled items in six tasks, written by two LLM annotator agents (one per task group) who did not see the methods |
| `scripts/run_subq.py` | **Hosted runs.** SubQ Snap 1.2 over `/v1/systemone` and SubQ Savant 1.4 over chat completions. Variants: `direct`, `invert` (inverted yes/no wording or reversed options), `repeat`, `atomic` (T1 split into three questions), `hardened` (untrusted text tagged and a guard sentence added) |
| `scripts/analyze_hosted.py` | Builds `results/hosted/analysis_hosted.md`: accuracy against local baselines, answered-only accuracy, precision and recall, threshold sweep, precision at realistic base rates, stability, injection, latency and cost |
| `scripts/common.py`, `scripts/prompts.py` | Loading, metrics (Wilson interval, macro-F1, per-class scores, ECE, selective coverage) and the shared prompt wording |
| `scripts/run_classic.py`, `scripts/run_slm.py`, `scripts/run_latency.py`, `scripts/analyze.py`, `scripts/summary_table.py`, `scripts/download_models.py` | Local baselines: rules, TF-IDF, embeddings, cross-encoders, NLI, fitted hybrids and small LLMs |
| `scripts/run_hosted.py` | Example adapter showing the same prompts against another provider. Not part of the evaluation |
| `results/hosted/` | Hosted result JSON, per-item predictions (Snap `direct` includes full option probabilities), summary log lines and `analysis_hosted.md` |
| `results/local/` | Local baseline results, summary log lines and `analysis.md` |

## Hosted models

| Model | Kind | Endpoint | Price (list, Dec 3, 2026) |
| --- | --- | --- | --- |
| `subq-snap-1.2` | Typed decision model, public preview | `POST https://api.subq.ai/v1/systemone` | $0.04 per M input tokens; output free |
| `subq-savant-1.4` | General LLM with mandatory reasoning, used only as the comparison arm | `POST https://api.subq.ai/v1/chat/completions` | $0.10 per M input, $0.50 per M output |

All hosted runs in this folder cost about $0.07 at list price. Latency was measured from a laptop in India over the public internet.

## Local baseline models

Downloaded from Hugging Face and run on CPU with remote code never trusted: `sentence-transformers/all-MiniLM-L6-v2` (Apache-2.0), `BAAI/bge-small-en-v1.5` and `BAAI/bge-base-en-v1.5` (MIT), `cross-encoder/ms-marco-MiniLM-L6-v2` (Apache-2.0), `BAAI/bge-reranker-base` (MIT), `cross-encoder/nli-deberta-v3-small` (Apache-2.0), `MoritzLaurer/deberta-v3-base-zeroshot-v2.0-c` (MIT; the variant without `-c` is non-commercial and was not used), `Qwen/Qwen3-0.6B` and `Qwen/Qwen3-1.7B` (Apache-2.0). Environment: Windows 11, AMD Ryzen 7 5800H, 15 GB RAM, Python 3.12.1, PyTorch 2.4.1+cpu, transformers 4.51.3, sentence-transformers 3.0.1, scikit-learn 1.6.1. Runs overlapped, so local timings are indicative only.

## Reproduce the hosted runs

They cost money; a full pass of all variants is under $0.10 at list price.

```sh
export SUBQ_API_KEY=...            # never commit it
python -I scripts/run_subq.py data results/hosted snap direct "" 4
python -I scripts/run_subq.py data results/hosted snap invert "" 4
python -I scripts/run_subq.py data results/hosted snap repeat "" 4
python -I scripts/run_subq.py data results/hosted snap atomic t1 4
python -I scripts/run_subq.py data results/hosted snap hardened "" 4
python -I scripts/run_subq.py data results/hosted savant direct "" 8
python -I scripts/analyze_hosted.py data results/hosted results/local results/hosted/analysis_hosted.md
```

## Known limitations

LLM-written cases with one annotator per task, which may favour LLM judges. Small sets (92–139 items) that are deliberately rich in positives and hard cases. Mostly blatant, static injections. One decision model and one general LLM. See chapter 06 §11 before reusing any number.
