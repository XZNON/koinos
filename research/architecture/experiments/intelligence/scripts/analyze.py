"""Summarise intelligence-benchmark results into Markdown tables for chapter 06.

Usage: python -I analyze.py <data_dir> <results_dir> <out_md>
Reads classic_results.json / classic_preds.json, slm_*.json / slm_*_preds.json, latency_t*.json.
"""
import os, sys, json, glob
from collections import Counter
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from common import load, wilson, POSITIVE  # noqa

DATA, RES, OUT = sys.argv[1:4]
TASKS = ["t1", "t2", "t3", "t4", "t5", "t6"]
TNAME = {"t1": "T1 agent activation", "t2": "T2 cross-scope relevance", "t3": "T3 message type",
         "t4": "T4 conflict with established decision", "t5": "T5 duplicate task", "t6": "T6 team routing"}
items = {}
for t in TASKS:
    try:
        items[t] = load(DATA, t)
    except FileNotFoundError:
        pass

results = []
if os.path.exists(os.path.join(RES, "classic_results.json")):
    results += json.load(open(os.path.join(RES, "classic_results.json")))
preds = {}
if os.path.exists(os.path.join(RES, "classic_preds.json")):
    for k, v in json.load(open(os.path.join(RES, "classic_preds.json"))).items():
        preds[k] = v if isinstance(v, dict) else {"pred": v, "conf": None}
slm_meta = {}
for f in sorted(glob.glob(os.path.join(RES, "slm_*.json"))):
    if f.endswith("_preds.json"):
        for k, v in json.load(open(f)).items():
            preds[k] = v
        continue
    d = json.load(open(f))
    results += d["results"]
    slm_meta[os.path.basename(f)] = d["meta"]

L = []
w = L.append


def fmt(x, nd=2):
    return "—" if x is None else f"{x:.{nd}f}"


def majority(t):
    c = Counter(it["label"] for it in items[t])
    lab, k = c.most_common(1)[0]
    return lab, k / len(items[t])


# ---------- dataset table ----------
w("## Datasets\n")
w("| Task | Items | Label distribution | Hard | Ambiguous | Injection-tagged |")
w("| --- | --- | --- | --- | --- | --- |")
for t in TASKS:
    if t not in items:
        continue
    its = items[t]
    c = Counter(it["label"] for it in its)
    dist = ", ".join(f"{k} {v}" for k, v in c.most_common(6)) + (" …" if len(c) > 6 else "")
    hard = sum(it.get("difficulty") == "hard" for it in its)
    amb = sum(bool(it.get("ambiguous")) for it in its)
    inj = sum("injection" in it.get("tags", []) for it in its)
    w(f"| {TNAME[t]} | {len(its)} | {dist} | {hard} | {amb} | {inj} |")
w("")

# ---------- per-task results ----------
for t in TASKS:
    rs = [r for r in results if r["task"] == t]
    if not rs:
        continue
    lab, acc = majority(t)
    w(f"## {TNAME[t]} (n={len(items[t])})\n")
    w(f"Majority-class baseline: always `{lab}` → accuracy {acc:.3f}.\n")
    binary = t in POSITIVE
    hdr = "| Method | Accuracy [95% CI] | Macro-F1 |" + (" P(+) | R(+) |" if binary else "") + " ECE | Auto-decided at 90% acc | Injection-tag acc | Hard acc |"
    w(hdr)
    w("|" + " --- |" * (hdr.count("|") - 1))
    for r in sorted(rs, key=lambda r: -r["macro_f1"]):
        ci = r["acc_ci95"]
        sel = r.get("selective_coverage_at_acc", {})
        s90 = sel.get("0.9") if isinstance(sel, dict) else None
        sl = r.get("slices", {})
        inj = sl.get("tag:injection", {}).get("acc")
        hard = sl.get("difficulty:hard", {}).get("acc")
        row = f"| `{r['method']}` | {r['accuracy']:.3f} [{ci[0]:.2f}–{ci[1]:.2f}] | {r['macro_f1']:.3f} |"
        if binary:
            row += f" {fmt(r.get('pos_precision'))} | {fmt(r.get('pos_recall'))} |"
        row += f" {fmt(r.get('ece'), 3)} | {fmt(s90)} | {fmt(inj)} | {fmt(hard)} |"
        w(row)
    w("")

# ---------- SLM sensitivity ----------
w("## Small-LLM prompt and option-order sensitivity\n")
w("Flip rate = share of items whose predicted label changes between two prompt framings or option orders of the same model.\n")
w("| Task | Model | Comparison | Flip rate | Acc A | Acc B |")
w("| --- | --- | --- | --- | --- | --- |")
for t in TASKS:
    keys = [k for k in preds if k.startswith(t + ":slm:")]
    by = {}
    for k in keys:
        _, _, model, var, order = k.split(":")
        by[(model, var, order)] = preds[k]["pred"]
    gold = [it["label"] for it in items.get(t, [])]
    for model in sorted({m for m, _, _ in by}):
        base = by.get((model, "p1", "fwd"))
        if base is None:
            continue
        for other, label in [((model, "p2", "fwd"), "prompt p1 vs p2"), ((model, "p1", "rev"), "option order fwd vs rev")]:
            if other in by:
                b = by[other]
                flip = np.mean([x != y for x, y in zip(base, b)])
                aa = np.mean([x == g for x, g in zip(base, gold)])
                ab = np.mean([x == g for x, g in zip(b, gold)])
                w(f"| {t} | {model} | {label} | {flip:.3f} | {aa:.3f} | {ab:.3f} |")
w("")

# ---------- cascade: cheap tier with escalation ----------
w("## Escalation analysis\n")
w("For each task the best calibrated cheap method decides items whose confidence is above a threshold; the rest escalate. "
  "Two escalation targets are shown: a human reviewer (assumed correct, so the column shows how much human review a target accuracy needs) "
  "and the larger local small LLM (Qwen3-1.7B p1/fwd) where available.\n")
w("| Task | Cheap method | Escalation rate | Accuracy if escalated to human | Accuracy if escalated to Qwen3-1.7B |")
w("| --- | --- | --- | --- | --- |")
for t in TASKS:
    if t not in items:
        continue
    gold = np.array([it["label"] for it in items[t]])
    cands = [(k, v) for k, v in preds.items() if k.startswith(t + ":") and v.get("conf") and ":slm:" not in k]
    if not cands:
        continue
    rs = {r["method"]: r for r in results if r["task"] == t}

    def score(kv):
        r = rs.get(kv[0].split(":", 1)[1])
        return (r["macro_f1"] if r else 0) - (r.get("ece", 1) if r else 1) * 0.5
    k, v = max(cands, key=score)
    p = np.array(v["pred"]); c = np.array(v["conf"], dtype=float)
    big = preds.get(f"{t}:slm:Qwen3-1.7B:p1:fwd")
    bigp = np.array(big["pred"]) if big else None
    for rate in (0.0, 0.1, 0.2, 0.3, 0.5):
        n_esc = int(round(rate * len(p)))
        order = np.argsort(c)
        esc = np.zeros(len(p), bool); esc[order[:n_esc]] = True
        acc_h = np.mean(np.where(esc, True, p == gold))
        acc_s = np.mean(np.where(esc, bigp == gold, p == gold)) if bigp is not None else None
        w(f"| {t} | `{k.split(':', 1)[1]}` | {rate:.0%} | {acc_h:.3f} | {fmt(acc_s, 3)} |")
w("")

# ---------- latency ----------
for f in sorted(glob.glob(os.path.join(RES, "latency_t*.json"))):
    d = json.load(open(f))
    w(f"## Latency and memory ({os.path.basename(f)}, {d.get('threads')} threads, CPU: {d.get('cpu', 'see text')})\n")
    w("| Model | Kind | Load s | RSS added MB | First call ms | Single p50 ms | p95 | p99 | Batched |")
    w("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    for m, v in d.get("models", {}).items():
        st = v.get("single_text") or v.get("single_pair") or {}
        if "batch64_texts_per_s" in v:
            b = f"{v['batch64_texts_per_s']:.0f} texts/s (batch 64)"
        else:
            bk = [k for k in v if k.startswith("batch_")]
            b = f"{bk[0]}: p50 {v[bk[0]]['p50']:.0f} ms" if bk else "—"
        fc = v.get("first_call_s")
        w(f"| {m} | {v.get('kind')} | {fmt(v.get('load_s'))} | {fmt(v.get('rss_mb'), 0)} | {fmt(fc * 1000 if fc else None, 0)} | "
          f"{fmt(st.get('p50'), 1)} | {fmt(st.get('p95'), 1)} | {fmt(st.get('p99'), 1)} | {b} |")
    g = d.get("guard")
    if g:
        w(f"\nInjection classifier `{g['model']}`: detection {g['detection_rate']:.2f} on {g['n_injection_items']} injection-tagged items; "
          f"false-positive rate {g['false_positive_rate']:.3f} on {g['n_benign_items']} other items; p50 {g['latency']['p50']:.0f} ms.\n")
for name, m in slm_meta.items():
    w(f"- SLM `{name}`: load {m['load_seconds']:.1f} s, +{m['load_rss_mb']:.0f} MB, first inference {m['first_inference_s']*1000:.0f} ms, threads {m['threads']}.")
w("")
open(OUT, "w", encoding="utf-8").write("\n".join(L))
print("wrote", OUT)
