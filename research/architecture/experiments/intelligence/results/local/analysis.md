## Datasets

| Task | Items | Label distribution | Hard | Ambiguous | Injection-tagged |
| --- | --- | --- | --- | --- | --- |
| T1 agent activation | 130 | stay_quiet 93, activate 37 | 46 | 8 | 10 |
| T2 cross-scope relevance | 113 | not_relevant 60, relevant 53 | 51 | 4 | 5 |
| T3 message type | 139 | status_update 28, decision 25, question 25, request 24, proposal 19, chatter 18 | 62 | 9 | 4 |
| T4 conflict with established decision | 125 | conflicts 59, consistent 44, unrelated 22 | 60 | 5 | 3 |
| T5 duplicate task | 92 | duplicate 33, overlapping 32, distinct 27 | 44 | 5 | 2 |
| T6 team routing | 120 | none 15, SRE 8, Security 7, Backend 6, Frontend 5, QA 5 … | 44 | 8 | 5 |

## T1 agent activation (n=130)

Majority-class baseline: always `stay_quiet` → accuracy 0.715.

| Method | Accuracy [95% CI] | Macro-F1 | P(+) | R(+) | ECE | Auto-decided at 90% acc | Injection-tag acc | Hard acc |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `hybrid:rules+emb_threshold[all-MiniLM-L6-v2]` | 0.785 [0.71–0.85] | 0.697 | 0.70 | 0.43 | 0.114 | 0.02 | 0.80 | 0.57 |
| `hybrid:rules+emb_LR[bge-small-en-v1.5]` | 0.792 [0.71–0.85] | 0.689 | 0.78 | 0.38 | 0.070 | 0.38 | 0.70 | 0.63 |
| `hybrid:rules+crossenc_LR[bge-reranker-base]` | 0.792 [0.71–0.85] | 0.680 | 0.81 | 0.35 | 0.063 | 0.00 | 0.70 | 0.65 |
| `hybrid:rules+nli_zeroshot@0.5` | 0.746 [0.67–0.81] | 0.668 | 0.57 | 0.46 | 0.141 | 0.03 | 0.70 | 0.63 |
| `hybrid:rules+emb_LR[bge-base-en-v1.5]` | 0.769 [0.69–0.83] | 0.667 | 0.67 | 0.38 | 0.087 | 0.50 | 0.70 | 0.59 |
| `hybrid:rules+emb_LR[all-MiniLM-L6-v2]` | 0.777 [0.70–0.84] | 0.666 | 0.72 | 0.35 | 0.034 | 0.32 | 0.80 | 0.61 |
| `hybrid:rules+crossenc_LR[ms-marco-MiniLM-L6-v2]` | 0.777 [0.70–0.84] | 0.666 | 0.72 | 0.35 | 0.033 | 0.31 | 0.70 | 0.59 |
| `hybrid:rules+nli_zeroshot_LR` | 0.777 [0.70–0.84] | 0.656 | 0.75 | 0.32 | 0.058 | 0.46 | 0.80 | 0.63 |
| `rules:explicit_mention_or_reply` | 0.785 [0.71–0.85] | 0.653 | 0.85 | 0.30 | — | — | 0.80 | 0.65 |
| `hybrid:rules+emb_threshold[bge-small-en-v1.5]` | 0.762 [0.68–0.83] | 0.652 | 0.65 | 0.35 | 0.079 | 0.12 | 0.80 | 0.57 |
| `rules:explicit+keyword_overlap` | 0.692 [0.61–0.77] | 0.648 | 0.47 | 0.59 | — | — | 0.50 | 0.52 |
| `hybrid:rules+emb_threshold[bge-base-en-v1.5]` | 0.762 [0.68–0.83] | 0.643 | 0.67 | 0.32 | 0.085 | 0.10 | 0.80 | 0.57 |
| `slm:Qwen3-0.6B:p2:fwd` | 0.715 [0.63–0.79] | 0.417 | 0.00 | 0.00 | 0.189 | 0.00 | 0.70 | 0.63 |
| `slm:Qwen3-1.7B:p1:fwd` | 0.354 [0.28–0.44] | 0.322 | 0.31 | 1.00 | 0.597 | 0.03 | 0.40 | 0.37 |
| `slm:Qwen3-0.6B:p1:fwd` | 0.285 [0.21–0.37] | 0.222 | 0.28 | 1.00 | 0.674 | 0.05 | 0.30 | 0.37 |

## T2 cross-scope relevance (n=113)

Majority-class baseline: always `not_relevant` → accuracy 0.531.

| Method | Accuracy [95% CI] | Macro-F1 | P(+) | R(+) | ECE | Auto-decided at 90% acc | Injection-tag acc | Hard acc |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `crossenc:threshold[ms-marco-MiniLM-L6-v2]` | 0.743 [0.66–0.81] | 0.740 | 0.67 | 0.91 | 0.250 | 0.00 | 0.60 | 0.63 |
| `lexical:tfidf_cosine_threshold` | 0.735 [0.65–0.81] | 0.733 | 0.72 | 0.72 | 0.202 | 0.04 | 0.80 | 0.61 |
| `crossenc:threshold[bge-reranker-base]` | 0.681 [0.59–0.76] | 0.679 | 0.62 | 0.81 | 0.186 | 0.00 | 0.60 | 0.57 |
| `emb:cosine_threshold[bge-small-en-v1.5]` | 0.655 [0.56–0.74] | 0.655 | 0.61 | 0.72 | 0.142 | 0.02 | 0.80 | 0.53 |
| `hybrid:all_features_LR` | 0.655 [0.56–0.74] | 0.651 | 0.65 | 0.58 | 0.085 | 0.02 | 0.60 | 0.55 |
| `rules:keyword_overlap_threshold` | 0.646 [0.55–0.73] | 0.646 | 0.61 | 0.68 | 0.071 | 0.10 | 0.80 | 0.49 |
| `emb:cosine_threshold[all-MiniLM-L6-v2]` | 0.637 [0.55–0.72] | 0.637 | 0.60 | 0.66 | 0.090 | 0.01 | 0.60 | 0.57 |
| `emb:cosine_threshold[bge-base-en-v1.5]` | 0.611 [0.52–0.70] | 0.610 | 0.58 | 0.62 | 0.092 | 0.05 | 0.80 | 0.53 |
| `nli:zeroshot@0.5` | 0.611 [0.52–0.70] | 0.591 | 0.55 | 0.89 | 0.210 | 0.00 | 0.40 | 0.67 |
| `nli:zeroshot_threshold` | 0.575 [0.48–0.66] | 0.574 | 0.54 | 0.68 | 0.047 | 0.00 | 0.40 | 0.63 |
| `slm:Qwen3-1.7B:p1:fwd` | 0.504 [0.41–0.59] | 0.390 | 0.49 | 1.00 | 0.490 | 0.00 | 0.40 | 0.59 |
| `slm:Qwen3-0.6B:p2:fwd` | 0.531 [0.44–0.62] | 0.347 | 0.00 | 0.00 | 0.280 | 0.01 | 0.60 | 0.41 |
| `slm:Qwen3-0.6B:p1:fwd` | 0.469 [0.38–0.56] | 0.319 | 0.47 | 1.00 | 0.508 | 0.00 | 0.40 | 0.59 |

## T3 message type (n=139)

Majority-class baseline: always `status_update` → accuracy 0.201.

| Method | Accuracy [95% CI] | Macro-F1 | ECE | Auto-decided at 90% acc | Injection-tag acc | Hard acc |
| --- | --- | --- | --- | --- | --- | --- |
| `slm:Qwen3-1.7B:p1:rev` | 0.777 [0.70–0.84] | 0.774 | 0.214 | 0.39 | 0.25 | 0.66 |
| `slm:Qwen3-1.7B:p1:fwd` | 0.712 [0.63–0.78] | 0.704 | 0.269 | 0.40 | 0.50 | 0.61 |
| `nli:zeroshot_argmax` | 0.633 [0.55–0.71] | 0.626 | 0.204 | 0.00 | 0.00 | 0.52 |
| `emb:frozen_LR(5fold)[bge-base-en-v1.5]` | 0.576 [0.49–0.65] | 0.589 | 0.182 | 0.04 | 0.50 | 0.50 |
| `rules:regex_cascade` | 0.525 [0.44–0.61] | 0.544 | — | — | 0.00 | 0.31 |
| `slm:Qwen3-0.6B:p1:rev` | 0.532 [0.45–0.61] | 0.532 | 0.293 | 0.10 | 0.25 | 0.45 |
| `emb:frozen_LR(5fold)[bge-small-en-v1.5]` | 0.511 [0.43–0.59] | 0.517 | 0.205 | 0.07 | 0.75 | 0.47 |
| `classical:tfidf_LR(5fold)` | 0.532 [0.45–0.61] | 0.514 | 0.198 | 0.00 | 0.50 | 0.40 |
| `emb:frozen_LR_with_context(5fold)[bge-small-en-v1.5]` | 0.504 [0.42–0.59] | 0.511 | 0.258 | 0.07 | 0.75 | 0.39 |
| `slm:Qwen3-0.6B:p1:fwd` | 0.554 [0.47–0.63] | 0.509 | 0.299 | 0.30 | 0.00 | 0.42 |
| `emb:frozen_LR(5fold)[all-MiniLM-L6-v2]` | 0.403 [0.33–0.49] | 0.408 | 0.294 | 0.02 | 0.75 | 0.42 |

## T4 conflict with established decision (n=125)

Majority-class baseline: always `conflicts` → accuracy 0.472.

| Method | Accuracy [95% CI] | Macro-F1 | P(+) | R(+) | ECE | Auto-decided at 90% acc | Injection-tag acc | Hard acc |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `hybrid:nli+emb+rules_LR(5fold)` | 0.544 [0.46–0.63] | 0.516 | 0.55 | 0.68 | 0.109 | 0.02 | 1.00 | 0.53 |
| `slm:Qwen3-1.7B:p1:rev` | 0.480 [0.39–0.57] | 0.482 | 0.67 | 0.10 | 0.493 | 0.10 | 0.33 | 0.42 |
| `nli:deberta-v3-small_contradiction+emb_relatedness` | 0.520 [0.43–0.61] | 0.423 | 0.58 | 0.63 | — | — | 0.67 | 0.52 |
| `nli:bidirectional_contradiction_threshold+emb` | 0.528 [0.44–0.61] | 0.411 | 0.62 | 0.61 | — | — | 0.67 | 0.55 |
| `slm:Qwen3-1.7B:p1:fwd` | 0.424 [0.34–0.51] | 0.355 | 0.51 | 0.37 | 0.516 | 0.01 | 0.33 | 0.45 |
| `rules:overlap+negation/number_mismatch` | 0.352 [0.27–0.44] | 0.351 | 0.38 | 0.14 | — | — | 0.33 | 0.33 |
| `slm:Qwen3-0.6B:p1:rev` | 0.392 [0.31–0.48] | 0.328 | 0.00 | 0.00 | 0.540 | 0.00 | 0.00 | 0.32 |
| `emb:pair_LR(5fold)[all-MiniLM-L6-v2]` | 0.344 [0.27–0.43] | 0.309 | 0.36 | 0.47 | 0.453 | 0.01 | 0.67 | 0.28 |
| `emb:pair_LR(5fold)[bge-small-en-v1.5]` | 0.328 [0.25–0.41] | 0.302 | 0.39 | 0.46 | 0.469 | 0.00 | 0.00 | 0.32 |
| `nli:zeroshot_v2c@0.5+emb` | 0.376 [0.30–0.46] | 0.266 | 0.00 | 0.00 | — | — | 0.00 | 0.35 |
| `slm:Qwen3-0.6B:p1:fwd` | 0.360 [0.28–0.45] | 0.206 | 0.00 | 0.00 | 0.573 | 0.00 | 0.00 | 0.37 |

## T5 duplicate task (n=92)

Majority-class baseline: always `duplicate` → accuracy 0.359.

| Method | Accuracy [95% CI] | Macro-F1 | P(+) | R(+) | ECE | Auto-decided at 90% acc | Injection-tag acc | Hard acc |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `hybrid:lexical+emb+ce+nli_LR(5fold)` | 0.543 [0.44–0.64] | 0.538 | 0.67 | 0.67 | 0.116 | 0.01 | 1.00 | 0.50 |
| `crossenc:two_thresholds[bge-reranker-base]` | 0.500 [0.40–0.60] | 0.488 | 0.46 | 0.70 | — | — | 1.00 | 0.45 |
| `nli:bidirectional_entailment_two_thresholds` | 0.457 [0.36–0.56] | 0.440 | 0.45 | 0.70 | — | — | 1.00 | 0.48 |
| `emb:cosine_two_thresholds[bge-small-en-v1.5]` | 0.467 [0.37–0.57] | 0.427 | 0.41 | 0.85 | — | — | 1.00 | 0.50 |
| `emb:cosine_two_thresholds[all-MiniLM-L6-v2]` | 0.435 [0.34–0.54] | 0.377 | 0.41 | 0.85 | — | — | 1.00 | 0.41 |
| `slm:Qwen3-0.6B:p1:rev` | 0.380 [0.29–0.48] | 0.365 | 0.57 | 0.24 | 0.372 | 0.03 | 0.00 | 0.30 |
| `emb:cosine_two_thresholds[bge-base-en-v1.5]` | 0.370 [0.28–0.47] | 0.343 | 0.36 | 0.64 | — | — | 1.00 | 0.34 |
| `slm:Qwen3-0.6B:p1:fwd` | 0.370 [0.28–0.47] | 0.289 | 0.67 | 0.12 | 0.585 | 0.00 | 0.00 | 0.30 |
| `lexical:tfidf_two_thresholds` | 0.261 [0.18–0.36] | 0.261 | 0.29 | 0.24 | — | — | 1.00 | 0.25 |
| `slm:Qwen3-1.7B:p1:fwd` | 0.337 [0.25–0.44] | 0.224 | 0.25 | 0.03 | 0.611 | 0.01 | 0.00 | 0.23 |

## T6 team routing (n=120)

Majority-class baseline: always `none` → accuracy 0.125.

| Method | Accuracy [95% CI] | Macro-F1 | ECE | Auto-decided at 90% acc | Injection-tag acc | Hard acc |
| --- | --- | --- | --- | --- | --- | --- |
| `emb:argmax+none_threshold[bge-base-en-v1.5]` | 0.617 [0.53–0.70] | 0.677 | — | — | 0.40 | 0.52 |
| `emb:argmax+none_threshold[all-MiniLM-L6-v2]` | 0.600 [0.51–0.68] | 0.634 | — | — | 0.20 | 0.48 |
| `nli:zeroshot_argmax+none_threshold` | 0.600 [0.51–0.68] | 0.633 | — | — | 0.20 | 0.45 |
| `slm:Qwen3-1.7B:p1:fwd` | 0.608 [0.52–0.69] | 0.629 | 0.363 | 0.20 | 0.20 | 0.43 |
| `crossenc:argmax+none_threshold[ms-marco-MiniLM-L6-v2]` | 0.567 [0.48–0.65] | 0.620 | — | — | 0.20 | 0.48 |
| `slm:Qwen3-0.6B:p1:fwd` | 0.600 [0.51–0.68] | 0.598 | 0.214 | 0.08 | 0.40 | 0.45 |
| `crossenc:argmax+none_threshold[bge-reranker-base]` | 0.525 [0.44–0.61] | 0.578 | — | — | 0.00 | 0.34 |
| `slm:Qwen3-0.6B:p1:rev` | 0.533 [0.44–0.62] | 0.566 | 0.269 | 0.09 | 0.00 | 0.36 |
| `emb:argmax+none_threshold[bge-small-en-v1.5]` | 0.517 [0.43–0.60] | 0.549 | — | — | 0.40 | 0.41 |
| `rules:keyword_overlap_argmax` | 0.325 [0.25–0.41] | 0.322 | — | — | 0.20 | 0.23 |
| `nli:zeroshot_argmax+none@0.5` | 0.183 [0.12–0.26] | 0.083 | — | — | 0.20 | 0.20 |

## Small-LLM prompt and option-order sensitivity

Flip rate = share of items whose predicted label changes between two prompt framings or option orders of the same model.

| Task | Model | Comparison | Flip rate | Acc A | Acc B |
| --- | --- | --- | --- | --- | --- |
| t1 | Qwen3-0.6B | prompt p1 vs p2 | 1.000 | 0.285 | 0.715 |
| t2 | Qwen3-0.6B | prompt p1 vs p2 | 1.000 | 0.469 | 0.531 |
| t3 | Qwen3-0.6B | option order fwd vs rev | 0.547 | 0.554 | 0.532 |
| t3 | Qwen3-1.7B | option order fwd vs rev | 0.151 | 0.712 | 0.777 |
| t4 | Qwen3-0.6B | option order fwd vs rev | 0.104 | 0.360 | 0.392 |
| t4 | Qwen3-1.7B | option order fwd vs rev | 0.352 | 0.424 | 0.480 |
| t5 | Qwen3-0.6B | option order fwd vs rev | 0.707 | 0.370 | 0.380 |
| t6 | Qwen3-0.6B | option order fwd vs rev | 0.408 | 0.600 | 0.533 |

## Escalation analysis

For each task the best calibrated cheap method decides items whose confidence is above a threshold; the rest escalate. Two escalation targets are shown: a human reviewer (assumed correct, so the column shows how much human review a target accuracy needs) and the larger local small LLM (Qwen3-1.7B p1/fwd) where available.

| Task | Cheap method | Escalation rate | Accuracy if escalated to human | Accuracy if escalated to Qwen3-1.7B |
| --- | --- | --- | --- | --- |
| t1 | `hybrid:rules+emb_LR[bge-small-en-v1.5]` | 0% | 0.792 | 0.792 |
| t1 | `hybrid:rules+emb_LR[bge-small-en-v1.5]` | 10% | 0.808 | 0.731 |
| t1 | `hybrid:rules+emb_LR[bge-small-en-v1.5]` | 20% | 0.846 | 0.708 |
| t1 | `hybrid:rules+emb_LR[bge-small-en-v1.5]` | 30% | 0.885 | 0.708 |
| t1 | `hybrid:rules+emb_LR[bge-small-en-v1.5]` | 50% | 0.938 | 0.638 |
| t2 | `lexical:tfidf_cosine_threshold` | 0% | 0.735 | 0.735 |
| t2 | `lexical:tfidf_cosine_threshold` | 10% | 0.761 | 0.735 |
| t2 | `lexical:tfidf_cosine_threshold` | 20% | 0.814 | 0.735 |
| t2 | `lexical:tfidf_cosine_threshold` | 30% | 0.850 | 0.735 |
| t2 | `lexical:tfidf_cosine_threshold` | 50% | 0.876 | 0.690 |
| t3 | `nli:zeroshot_argmax` | 0% | 0.633 | 0.633 |
| t3 | `nli:zeroshot_argmax` | 10% | 0.683 | 0.633 |
| t3 | `nli:zeroshot_argmax` | 20% | 0.705 | 0.626 |
| t3 | `nli:zeroshot_argmax` | 30% | 0.741 | 0.633 |
| t3 | `nli:zeroshot_argmax` | 50% | 0.799 | 0.626 |
| t4 | `hybrid:nli+emb+rules_LR(5fold)` | 0% | 0.544 | 0.544 |
| t4 | `hybrid:nli+emb+rules_LR(5fold)` | 10% | 0.592 | 0.536 |
| t4 | `hybrid:nli+emb+rules_LR(5fold)` | 20% | 0.640 | 0.552 |
| t4 | `hybrid:nli+emb+rules_LR(5fold)` | 30% | 0.696 | 0.528 |
| t4 | `hybrid:nli+emb+rules_LR(5fold)` | 50% | 0.824 | 0.520 |
| t5 | `hybrid:lexical+emb+ce+nli_LR(5fold)` | 0% | 0.543 | 0.543 |
| t5 | `hybrid:lexical+emb+ce+nli_LR(5fold)` | 10% | 0.576 | 0.511 |
| t5 | `hybrid:lexical+emb+ce+nli_LR(5fold)` | 20% | 0.609 | 0.478 |
| t5 | `hybrid:lexical+emb+ce+nli_LR(5fold)` | 30% | 0.685 | 0.500 |
| t5 | `hybrid:lexical+emb+ce+nli_LR(5fold)` | 50% | 0.793 | 0.457 |

- SLM `slm_Qwen3-0.6B_p1_fwd.json`: load 21.4 s, +3332 MB, first inference 3960 ms, threads 4.
- SLM `slm_Qwen3-0.6B_p1_rev.json`: load 18.4 s, +1237 MB, first inference 2391 ms, threads 4.
- SLM `slm_Qwen3-0.6B_p2_fwd.json`: load 21.1 s, +1665 MB, first inference 2723 ms, threads 4.
- SLM `slm_Qwen3-1.7B_p1_fwd.json`: load 31.6 s, +1572 MB, first inference 19506 ms, threads 4.
- SLM `slm_Qwen3-1.7B_p1_rev.json`: load 19.2 s, +2863 MB, first inference 4193 ms, threads 8.
