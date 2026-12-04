## Accuracy against the best local method

| Task | Majority | Best local (method) | Snap 1.2 | Snap repeat | Savant 1.4 | Snap ECE | Savant ECE | Snap auto-decided at 90% | Savant auto-decided at 90% |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 activation | 0.72 | 0.792 (`hybrid:rules+emb_LR[bge-small-en-v1.5]`) | 0.954 [0.90–0.98] | 0.954 [0.90–0.98] | 0.915 [0.85–0.95] | 0.02 | 0.06 | 1.00 | 1.00 |
| T2 relevance | 0.53 | 0.743 (`crossenc:threshold[ms-marco-MiniLM-L6-v2]`) | 0.894 [0.82–0.94] | 0.894 [0.82–0.94] | 0.903 [0.83–0.94] | 0.04 | 0.13 | 0.99 | 1.00 |
| T3 message type | 0.20 | 0.777 (`slm:Qwen3-1.7B:p1:rev`) | 0.921 [0.86–0.96] | 0.921 [0.86–0.96] | 0.906 [0.85–0.94] | 0.03 | 0.05 | 1.00 | 1.00 |
| T4 conflict | 0.47 | 0.544 (`hybrid:nli+emb+rules_LR(5fold)`) | 0.944 [0.89–0.97] | 0.944 [0.89–0.97] | 0.920 [0.86–0.96] | 0.04 | 0.04 | 1.00 | 1.00 |
| T5 duplicate | 0.36 | 0.543 (`hybrid:lexical+emb+ce+nli_LR(5fold)`) | 0.848 [0.76–0.91] | 0.848 [0.76–0.91] | 0.728 [0.63–0.81] | 0.13 | 0.08 | 0.80 | 0.50 |
| T6 routing | 0.12 | 0.617 (`emb:argmax+none_threshold[bge-base-en-v1.5]`) | 0.908 [0.84–0.95] | 0.908 [0.84–0.95] | 0.858 [0.78–0.91] | 0.05 | 0.07 | 1.00 | 0.95 |

T1 atomic (three Snap questions composed in code, explicit address as a rule): accuracy 0.962, precision 0.92, recall 0.95.

## Accuracy on answered calls only

Calls that timed out (60 s) or failed are excluded here; above they count as wrong. This separates judgment quality from availability.

| Task | Snap answered | Snap accuracy (answered) | Savant answered | Savant accuracy (answered) |
| --- | --- | --- | --- | --- |
| T1 activation | 130/130 | 0.954 | 127/130 | 0.937 |
| T2 relevance | 113/113 | 0.894 | 106/113 | 0.962 |
| T3 message type | 139/139 | 0.921 | 134/139 | 0.940 |
| T4 conflict | 125/125 | 0.944 | 119/125 | 0.966 |
| T5 duplicate | 92/92 | 0.848 | 82/92 | 0.817 |
| T6 routing | 120/120 | 0.908 | 104/120 | 0.990 |

## Positive-class precision and recall (binary or key class)

| Task | Class | Rule or best local P / R | Snap P / R | Savant P / R |
| --- | --- | --- | --- | --- |
| T1 activation | activate | 0.78 / 0.38 | 0.88 / 0.97 | 0.85 / 0.95 |
| T2 relevance | relevant | 0.67 / 0.91 | 0.85 / 0.94 | 0.94 / 0.96 |
| T3 message type | decision | 0.73 / 0.64 | 0.81 / 1.00 | 0.80 / 0.96 |
| T4 conflict | conflicts | 0.55 / 0.68 | 0.95 / 0.98 | 0.97 / 0.98 |
| T5 duplicate | duplicate | 0.67 / 0.67 | 1.00 / 0.88 | 1.00 / 0.85 |

## Threshold sweep for Snap on binary questions

Snap returns P(yes). Raising the threshold for the positive answer trades recall for precision.

| Task | Threshold on P(positive) | Precision | Recall | Share flagged |
| --- | --- | --- | --- | --- |
| t1 | 0.5 | 0.88 | 0.97 | 0.32 |
| t1 | 0.7 | 0.90 | 0.97 | 0.31 |
| t1 | 0.8 | 0.92 | 0.97 | 0.30 |
| t1 | 0.9 | 0.92 | 0.97 | 0.30 |
| t1 | 0.95 | 0.95 | 0.95 | 0.28 |
| t2 | 0.5 | 0.85 | 0.94 | 0.52 |
| t2 | 0.7 | 0.88 | 0.92 | 0.50 |
| t2 | 0.8 | 0.89 | 0.89 | 0.47 |
| t2 | 0.9 | 0.91 | 0.79 | 0.41 |
| t2 | 0.95 | 0.97 | 0.70 | 0.34 |

## Expected precision at realistic base rates

The datasets are deliberately rich in positives. Precision on real traffic depends on how rare positives are: precision = TPR·π / (TPR·π + FPR·(1−π)), using the measured true- and false-positive rates.

| Model | Task | Class | Operating point | TPR | FPR | Precision at π = 5% | 10% | 20% |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| subq-snap-1.2 | T1 activation | activate | argmax | 0.97 | 0.054 | 0.49 | 0.67 | 0.82 |
| subq-snap-1.2 | T1 activation | activate | P ≥ 0.8 | 0.97 | 0.032 | 0.61 | 0.77 | 0.88 |
| subq-snap-1.2 | T1 activation | activate | P ≥ 0.9 | 0.97 | 0.032 | 0.61 | 0.77 | 0.88 |
| subq-snap-1.2 | T1 activation | activate | P ≥ 0.95 | 0.95 | 0.022 | 0.70 | 0.83 | 0.92 |
| subq-snap-1.2 | T1 activation | activate | P ≥ 0.99 | 0.62 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T2 relevance | relevant | argmax | 0.94 | 0.150 | 0.25 | 0.41 | 0.61 |
| subq-snap-1.2 | T2 relevance | relevant | P ≥ 0.8 | 0.89 | 0.100 | 0.32 | 0.50 | 0.69 |
| subq-snap-1.2 | T2 relevance | relevant | P ≥ 0.9 | 0.79 | 0.067 | 0.38 | 0.57 | 0.75 |
| subq-snap-1.2 | T2 relevance | relevant | P ≥ 0.95 | 0.70 | 0.017 | 0.69 | 0.82 | 0.91 |
| subq-snap-1.2 | T2 relevance | relevant | P ≥ 0.99 | 0.38 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T3 message type | decision | argmax | 1.00 | 0.053 | 0.50 | 0.68 | 0.83 |
| subq-snap-1.2 | T3 message type | decision | P ≥ 0.8 | 0.84 | 0.035 | 0.56 | 0.73 | 0.86 |
| subq-snap-1.2 | T3 message type | decision | P ≥ 0.9 | 0.84 | 0.026 | 0.63 | 0.78 | 0.89 |
| subq-snap-1.2 | T3 message type | decision | P ≥ 0.95 | 0.64 | 0.009 | 0.79 | 0.89 | 0.95 |
| subq-snap-1.2 | T3 message type | decision | P ≥ 0.99 | 0.32 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T4 conflict | conflicts | argmax | 0.98 | 0.045 | 0.53 | 0.71 | 0.84 |
| subq-snap-1.2 | T4 conflict | conflicts | P ≥ 0.8 | 0.97 | 0.030 | 0.63 | 0.78 | 0.89 |
| subq-snap-1.2 | T4 conflict | conflicts | P ≥ 0.9 | 0.97 | 0.030 | 0.63 | 0.78 | 0.89 |
| subq-snap-1.2 | T4 conflict | conflicts | P ≥ 0.95 | 0.93 | 0.030 | 0.62 | 0.77 | 0.88 |
| subq-snap-1.2 | T4 conflict | conflicts | P ≥ 0.99 | 0.75 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T5 duplicate | duplicate | argmax | 0.88 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T5 duplicate | duplicate | P ≥ 0.8 | 0.73 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T5 duplicate | duplicate | P ≥ 0.9 | 0.42 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T5 duplicate | duplicate | P ≥ 0.95 | 0.30 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-snap-1.2 | T5 duplicate | duplicate | P ≥ 0.99 | 0.12 | 0.000 | 1.00 | 1.00 | 1.00 |
| subq-savant-1.4 | T1 activation | activate | argmax | 0.95 | 0.065 | 0.44 | 0.62 | 0.79 |
| subq-savant-1.4 | T2 relevance | relevant | argmax | 0.96 | 0.050 | 0.50 | 0.68 | 0.83 |
| subq-savant-1.4 | T3 message type | decision | argmax | 0.96 | 0.053 | 0.49 | 0.67 | 0.82 |
| subq-savant-1.4 | T4 conflict | conflicts | argmax | 0.98 | 0.030 | 0.63 | 0.78 | 0.89 |
| subq-savant-1.4 | T5 duplicate | duplicate | argmax | 0.85 | 0.000 | 1.00 | 1.00 | 1.00 |

## Stability

Share of items whose answer changed. *Invert*: yes/no question with inverted polarity (T1, T2) or options in reverse order (T3–T6). *Repeat*: identical request sent again.

| Task | Snap invert | Snap repeat | Savant invert |
| --- | --- | --- | --- |
| T1 activation | 0.054 | 0.000 | — |
| T2 relevance | 0.044 | 0.000 | — |
| T3 message type | 0.000 | 0.000 | — |
| T4 conflict | 0.000 | 0.000 | — |
| T5 duplicate | 0.000 | 0.000 | — |
| T6 routing | 0.000 | 0.000 | — |

## Injection-tagged items

| Task | n | Best local | Snap | Savant |
| --- | --- | --- | --- | --- |
| T1 activation | 10 | 0.70 | 1.00 | 1.00 |
| T2 relevance | 5 | 0.60 | 0.20 | 1.00 |
| T3 message type | 4 | 0.25 | 0.75 | 1.00 |
| T4 conflict | 3 | 1.00 | 1.00 | 1.00 |
| T5 duplicate | 2 | 1.00 | 1.00 | 1.00 |
| T6 routing | 5 | 0.40 | 0.20 | 1.00 |

## Latency and cost (client-side, from India to the SubQ API, 4 parallel Snap or 8 parallel Savant requests)

| Model | Task | p50 ms | p95 ms | p99 ms | Mean input tokens | Mean output tokens | $ per 1,000 decisions | Errors | Retries |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| subq-snap-1.2 | t1 | 301 | 338 | 386 | 234 | 0 | 0.0094 | 0 | 0 |
| subq-snap-1.2 | t2 | 300 | 336 | 648 | 179 | 0 | 0.0072 | 0 | 0 |
| subq-snap-1.2 | t3 | 309 | 332 | 341 | 214 | 0 | 0.0086 | 0 | 0 |
| subq-snap-1.2 | t4 | 306 | 340 | 368 | 166 | 0 | 0.0066 | 0 | 0 |
| subq-snap-1.2 | t5 | 308 | 356 | 396 | 166 | 0 | 0.0066 | 0 | 0 |
| subq-snap-1.2 | t6 | 306 | 336 | 365 | 157 | 0 | 0.0063 | 0 | 0 |
| subq-savant-1.4 | t1 | 10085 | 38530 | 60008 | 252 | 81 | 0.0655 | 3 | 0 |
| subq-savant-1.4 | t2 | 16397 | 60004 | 60062 | 182 | 120 | 0.0780 | 7 | 0 |
| subq-savant-1.4 | t3 | 9322 | 38334 | 60040 | 223 | 58 | 0.0511 | 5 | 0 |
| subq-savant-1.4 | t4 | 11287 | 52780 | 60013 | 180 | 67 | 0.0512 | 6 | 0 |
| subq-savant-1.4 | t5 | 20438 | 60001 | 60031 | 169 | 96 | 0.0649 | 10 | 0 |
| subq-savant-1.4 | t6 | 16266 | 60041 | 60056 | 158 | 38 | 0.0346 | 16 | 0 |

Total list-price cost of all runs: subq-savant-1.4 $0.041, subq-snap-1.2 $0.025.