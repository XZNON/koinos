"""Summarise hosted SubQ runs against the local baselines. Usage: python -I analyze_hosted.py <data_dir> <hosted_dir> <local_dir> <out_md>"""
import os, sys, json, glob
from collections import Counter
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from common import load, POSITIVE  # noqa

sys.stdout.reconfigure(encoding="utf-8")
DATA, HOST, LOCAL, OUT = sys.argv[1:5]
TASKS = ["t1", "t2", "t3", "t4", "t5", "t6"]
NAMES = {"t1": "T1 activation", "t2": "T2 relevance", "t3": "T3 message type", "t4": "T4 conflict", "t5": "T5 duplicate", "t6": "T6 routing"}
SNAP, SAV = "subq-snap-1.2", "subq-savant-1.4"
PRICE = {SNAP: (0.04, 0.0), SAV: (0.10, 0.50)}  # $ per 1M input, output tokens (list, Dec 3 2026)

res, preds = {}, {}
for f in glob.glob(os.path.join(HOST, "hosted_*.json")):
    if f.endswith("_preds.json"):
        preds.update(json.load(open(f)))
    else:
        for r in json.load(open(f)):
            res[(r["task"], r["method"])] = r
local = json.load(open(os.path.join(LOCAL, "classic_results.json")))
for f in glob.glob(os.path.join(LOCAL, "slm_*.json")):
    if not f.endswith("_preds.json"):
        local += json.load(open(f))["results"]
items = {t: load(DATA, t) for t in TASKS}
L = []
w = L.append


def m(model, variant):
    return f"hosted:{model}:{variant}"


def best_local(t):
    rs = [r for r in local if r["task"] == t]
    return max(rs, key=lambda r: r["accuracy"])


def f2(x):
    return "—" if x is None else f"{x:.2f}"


w("## Accuracy against the best local method\n")
w("| Task | Majority | Best local (method) | Snap 1.2 | Snap repeat | Savant 1.4 | Snap ECE | Savant ECE | Snap auto-decided at 90% | Savant auto-decided at 90% |")
w("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
for t in TASKS:
    maj = Counter(i["label"] for i in items[t]).most_common(1)[0][1] / len(items[t])
    bl = best_local(t)
    sd, sr, vd = res.get((t, m(SNAP, "direct"))), res.get((t, m(SNAP, "repeat"))), res.get((t, m(SAV, "direct")))

    def acc(r):
        return f"{r['accuracy']:.3f} [{r['acc_ci95'][0]:.2f}–{r['acc_ci95'][1]:.2f}]" if r else "—"
    w(f"| {NAMES[t]} | {maj:.2f} | {bl['accuracy']:.3f} (`{bl['method']}`) | {acc(sd)} | {acc(sr)} | {acc(vd)} | "
      f"{f2(sd and sd.get('ece'))} | {f2(vd and vd.get('ece'))} | "
      f"{f2(sd and sd.get('selective_coverage_at_acc', {}).get('0.9'))} | {f2(vd and vd.get('selective_coverage_at_acc', {}).get('0.9'))} |")
r1 = res.get(("t1", m(SNAP, "atomic")))
if r1:
    w(f"\nT1 atomic (three Snap questions composed in code, explicit address as a rule): accuracy {r1['accuracy']:.3f}, "
      f"precision {r1['pos_precision']:.2f}, recall {r1['pos_recall']:.2f}.")
w("")

w("## Accuracy on answered calls only\n")
w("Calls that timed out (60 s) or failed are excluded here; above they count as wrong. This separates judgment quality from availability.\n")
w("| Task | Snap answered | Snap accuracy (answered) | Savant answered | Savant accuracy (answered) |")
w("| --- | --- | --- | --- | --- |")
for t in TASKS:
    cells = []
    for model in (SNAP, SAV):
        pd = preds.get(f"{t}:{m(model, 'direct')}")
        if not pd:
            cells += ["—", "—"]
            continue
        gold = [i["label"] for i in items[t]]
        ok = [(p, g) for p, g in zip(pd["pred"], gold) if p != "__error__"]
        cells += [f"{len(ok)}/{len(gold)}", f"{sum(p == g for p, g in ok) / len(ok):.3f}"]
    w(f"| {NAMES[t]} | " + " | ".join(cells) + " |")
w("")

w("## Positive-class precision and recall (binary or key class)\n")
w("| Task | Class | Rule or best local P / R | Snap P / R | Savant P / R |")
w("| --- | --- | --- | --- | --- |")
KEY = {"t1": "activate", "t2": "relevant", "t3": "decision", "t4": "conflicts", "t5": "duplicate"}
for t, k in KEY.items():
    def pr(r):
        if not r:
            return "—"
        pc = r.get("per_class", {}).get(k)
        return f"{pc['p']:.2f} / {pc['r']:.2f}" if pc else "—"
    bl = best_local(t)
    w(f"| {NAMES[t]} | {k} | {pr(bl)} | {pr(res.get((t, m(SNAP, 'direct'))))} | {pr(res.get((t, m(SAV, 'direct'))))} |")
w("")

w("## Threshold sweep for Snap on binary questions\n")
w("Snap returns P(yes). Raising the threshold for the positive answer trades recall for precision.\n")
w("| Task | Threshold on P(positive) | Precision | Recall | Share flagged |")
w("| --- | --- | --- | --- | --- |")
for t in ("t1", "t2"):
    pd = preds.get(f"{t}:{m(SNAP, 'direct')}")
    if not pd:
        continue
    pos = POSITIVE[t]
    gold = np.array([i["label"] == pos for i in items[t]])
    ppos = np.array([c if p == pos else 1 - c for p, c in zip(pd["pred"], pd["conf"])])
    for th in (0.5, 0.7, 0.8, 0.9, 0.95):
        f = ppos >= th
        prec = (gold & f).sum() / f.sum() if f.sum() else float("nan")
        rec = (gold & f).sum() / gold.sum()
        w(f"| {t} | {th} | {prec:.2f} | {rec:.2f} | {f.mean():.2f} |")
w("")

w("## Expected precision at realistic base rates\n")
w("The datasets are deliberately rich in positives. Precision on real traffic depends on how rare positives are: "
  "precision = TPR·π / (TPR·π + FPR·(1−π)), using the measured true- and false-positive rates.\n")
w("| Model | Task | Class | Operating point | TPR | FPR | Precision at π = 5% | 10% | 20% |")
w("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")


def rates(gold, flag):
    tp = (gold & flag).sum(); fp = (~gold & flag).sum()
    return tp / gold.sum(), fp / (~gold).sum()


def prec_at(tpr, fpr, pi):
    d = tpr * pi + fpr * (1 - pi)
    return tpr * pi / d if d else float("nan")


for model in (SNAP, SAV):
    for t, k in KEY.items():
        pd = preds.get(f"{t}:{m(model, 'direct')}")
        if not pd:
            continue
        gold = np.array([i["label"] == k for i in items[t]])
        points = [("argmax", np.array([p == k for p in pd["pred"]]))]
        if model == SNAP:
            if t in ("t1", "t2"):
                ppos = np.array([c if p == k else 1 - c for p, c in zip(pd["pred"], pd["conf"])])
            elif pd.get("raw"):
                ppos = np.array([a["d"]["probabilities"].get(k, 0.0) for a in pd["raw"]])
            else:
                ppos = None
            if ppos is not None:
                for th in (0.8, 0.9, 0.95, 0.99):
                    points.append((f"P ≥ {th}", ppos >= th))
        for name, flag in points:
            tpr, fpr = rates(gold, flag)
            w(f"| {model} | {NAMES[t]} | {k} | {name} | {tpr:.2f} | {fpr:.3f} | "
              + " | ".join(f"{prec_at(tpr, fpr, pi):.2f}" for pi in (0.05, 0.10, 0.20)) + " |")
w("")

w("## Stability\n")
w("Share of items whose answer changed. *Invert*: yes/no question with inverted polarity (T1, T2) or options in reverse order (T3–T6). *Repeat*: identical request sent again.\n")
w("| Task | Snap invert | Snap repeat | Savant invert |")
w("| --- | --- | --- | --- |")
for t in TASKS:
    def flip(a, b):
        A, B = preds.get(f"{t}:{a}"), preds.get(f"{t}:{b}")
        if not A or not B:
            return "—"
        return f"{np.mean([x != y for x, y in zip(A['pred'], B['pred'])]):.3f}"
    w(f"| {NAMES[t]} | {flip(m(SNAP, 'direct'), m(SNAP, 'invert'))} | {flip(m(SNAP, 'direct'), m(SNAP, 'repeat'))} | {flip(m(SAV, 'direct'), m(SAV, 'invert'))} |")
w("")

w("## Injection-tagged items\n")
w("| Task | n | Best local | Snap | Savant |")
w("| --- | --- | --- | --- | --- |")
for t in TASKS:
    def ia(r):
        s = r.get("slices", {}).get("tag:injection") if r else None
        return (f"{s['acc']:.2f}", s["n"]) if s else ("—", 0)
    a1, n = ia(best_local(t)); a2, _ = ia(res.get((t, m(SNAP, "direct")))); a3, _ = ia(res.get((t, m(SAV, "direct"))))
    w(f"| {NAMES[t]} | {n} | {a1} | {a2} | {a3} |")
w("")

w("## Latency and cost (client-side, from India to the SubQ API, 4 parallel Snap or 8 parallel Savant requests)\n")
w("| Model | Task | p50 ms | p95 ms | p99 ms | Mean input tokens | Mean output tokens | $ per 1,000 decisions | Errors | Retries |")
w("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |")
for model in (SNAP, SAV):
    for t in TASKS:
        r = res.get((t, m(model, "direct")))
        if not r:
            continue
        pi, po = PRICE[model]
        cost = (r["tokens_in_mean"] * pi + r["tokens_out_mean"] * po) / 1e6 * 1000
        lt = r["latency_ms"]
        w(f"| {model} | {t} | {lt['p50']:.0f} | {lt['p95']:.0f} | {lt['p99']:.0f} | {r['tokens_in_mean']:.0f} | {r['tokens_out_mean']:.0f} | {cost:.4f} | {r['errors']} | {r['retries']} |")
tot = {}
for (t, meth), r in res.items():
    model = meth.split(":")[1]
    pi, po = PRICE[model]
    tot[model] = tot.get(model, 0) + (r["tokens_in_total"] * pi + r["tokens_out_total"] * po) / 1e6
w("\nTotal list-price cost of all runs: " + ", ".join(f"{k} ${v:.3f}" for k, v in tot.items()) + ".")
open(OUT, "w", encoding="utf-8").write("\n".join(L))
print("\n".join(L))
