"""Small language model as a constrained decision model: next-token scoring over label tokens.

Usage: python -I run_slm.py <data_dir> <out_dir> <hf_model> <variant p1|p2> <order fwd|rev> [tasks]
Probability = softmax over the candidate answer tokens only (renormalised), greedy, thinking disabled.
"""
import os, sys, json, time
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa
import torch
torch.set_num_threads(int(os.environ.get("SLM_THREADS", "8")))
from transformers import AutoTokenizer, AutoModelForCausalLM

DATA, OUT, MODEL, VAR, ORDER = sys.argv[1:6]
TASKSEL = sys.argv[6].split(",") if len(sys.argv) > 6 else ["t1", "t2", "t3", "t4", "t5", "t6"]
os.makedirs(OUT, exist_ok=True)
import prompts as P
P.configure(VAR, ORDER)
SYS, PROMPTS = P.SYS, P.PROMPTS

t0 = time.perf_counter(); r0 = rss_mb()
tok = AutoTokenizer.from_pretrained(MODEL)
model = AutoModelForCausalLM.from_pretrained(MODEL, torch_dtype=torch.float32).eval()
load_s = time.perf_counter() - t0; load_rss = rss_mb() - r0


def cand_ids(word):
    ids = set()
    for v in (word, word.capitalize(), " " + word, " " + word.capitalize(), word.upper()):
        t = tok.encode(v, add_special_tokens=False)
        if len(t) >= 1:
            ids.add(t[0])
    return sorted(ids)


def score(prompt, cands):
    msgs = [{"role": "system", "content": SYS}, {"role": "user", "content": prompt}]
    try:
        text = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    except TypeError:
        text = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
    enc = tok(text, return_tensors="pt")
    with torch.inference_mode():
        logits = model(**enc).logits[0, -1]
    lp = torch.log_softmax(logits.float(), -1)
    vals = []
    for c in cands:
        ids = cand_ids(c)
        vals.append(torch.logsumexp(lp[ids], 0).item())
    vals = np.array(vals)
    mass = float(np.exp(vals).sum())
    p = np.exp(vals - vals.max()); p /= p.sum()
    return p, mass, enc["input_ids"].shape[1]


RES, PRED = [], {}
first = None
for t in TASKSEL:
    try:
        items = load(DATA, t)
    except FileNotFoundError:
        continue
    if int(os.environ.get("SLM_LIMIT", "0")):  # latency-only runs on a quiet machine
        items = items[: int(os.environ["SLM_LIMIT"])]
    preds, confs, lats, masses, ntok, probs = [], [], [], [], [], []
    for it in items:
        prompt, cands, mp = PROMPTS[t](it)
        ts = time.perf_counter()
        p, mass, n = score(prompt, cands)
        dt = time.perf_counter() - ts
        if first is None:
            first = dt
        i = int(p.argmax())
        preds.append(mp[cands[i]]); confs.append(float(p[i])); lats.append(dt); masses.append(mass); ntok.append(n)
        probs.append({mp[c]: float(pp) for c, pp in zip(cands, p)})
    name = f"slm:{MODEL.split('/')[-1]}:{VAR}:{ORDER}"
    r = evaluate(t, items, preds, confs, lats, name)
    r["answer_token_mass_mean"] = float(np.mean(masses))
    r["prompt_tokens_mean"] = float(np.mean(ntok))
    RES.append(r)
    PRED[f"{t}:{name}"] = {"pred": preds, "conf": confs, "probs": probs, "lat": lats}
    print(f"{t:3} {name:40} acc={r['accuracy']:.3f} macroF1={r['macro_f1']:.3f} ECE={r['ece']:.3f} "
          f"p50={r['latency_ms']['p50']:.0f}ms p95={r['latency_ms']['p95']:.0f}ms tok={r['prompt_tokens_mean']:.0f} mass={r['answer_token_mass_mean']:.2f}", flush=True)
meta = {"model": MODEL, "variant": VAR, "order": ORDER, "load_seconds": load_s, "load_rss_mb": load_rss,
        "first_inference_s": first, "threads": torch.get_num_threads()}
tag = f"{MODEL.split('/')[-1]}_{VAR}_{ORDER}"
json.dump({"meta": meta, "results": RES}, open(os.path.join(OUT, f"slm_{tag}.json"), "w"), indent=1, default=float)
json.dump(PRED, open(os.path.join(OUT, f"slm_{tag}_preds.json"), "w"))
print("META", json.dumps(meta))
