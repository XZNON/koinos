"""Best method per family per task, for chapter 06 §6.1. Usage: python -I summary_table.py <data_dir> <results_dir>"""
import os, sys, json, glob
from collections import Counter
sys.path.insert(0, os.path.dirname(__file__))
from common import load  # noqa

sys.stdout.reconfigure(encoding="utf-8")
DATA, RES = sys.argv[1:3]
TASKS = ["t1", "t2", "t3", "t4", "t5", "t6"]
NAMES = {"t1": "T1 activation", "t2": "T2 relevance", "t3": "T3 message type", "t4": "T4 conflict",
         "t5": "T5 duplicate", "t6": "T6 routing"}
results = json.load(open(os.path.join(RES, "classic_results.json")))
for f in glob.glob(os.path.join(RES, "slm_*.json")):
    if not f.endswith("_preds.json"):
        results += json.load(open(f))["results"]


def family(m):
    if m.startswith("slm:"):
        return "Qwen3-1.7B" if "1.7B" in m else "Qwen3-0.6B" if ":p1:fwd" in m else None
    if m.startswith("rules:") or m.startswith("lexical:") or m.startswith("classical:"):
        return "rules/lexical"
    if m.startswith("hybrid:"):
        return "hybrid"
    if m.startswith("emb:"):
        return "embeddings"
    if m.startswith("crossenc:"):
        return "cross-encoder"
    if m.startswith("nli:"):
        return "NLI"
    return None


FAM = ["rules/lexical", "embeddings", "cross-encoder", "NLI", "hybrid", "Qwen3-0.6B", "Qwen3-1.7B"]
print("| Task | Majority | " + " | ".join(FAM) + " |")
print("| --- | --- |" + " --- |" * len(FAM))
for t in TASKS:
    its = load(DATA, t)
    maj = Counter(i["label"] for i in its).most_common(1)[0][1] / len(its)
    best = {}
    for r in results:
        if r["task"] != t:
            continue
        f = family(r["method"])
        if f and (f not in best or r["accuracy"] > best[f]["accuracy"]):
            best[f] = r
    cells = [f"{best[f]['accuracy']:.2f}" if f in best else "—" for f in FAM]
    top = max(best.values(), key=lambda r: r["accuracy"])["accuracy"]
    cells = [f"**{c}**" if c != "—" and abs(float(c) - top) < 0.005 else c for c in cells]
    print(f"| {NAMES[t]} | {maj:.2f} | " + " | ".join(cells) + " |")
