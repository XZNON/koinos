"""Hosted LLM as a typed decision model (Claude Haiku 5.5 by default) on the same prompts as run_slm.py.

NOT RUN in the December 3 research session (no API credentials on the research machine).
Requires: pip install anthropic; credentials via `ant auth login` or ANTHROPIC_API_KEY.
Usage: python run_hosted.py <data_dir> <out_dir> [model=claude-haiku-5-5] [variant=p1] [order=fwd] [repeats=3] [tasks]

Output is an enum-constrained JSON object {"answer": <letter|yes|no>, "confidence": 0..1} via structured outputs.
The Messages API does not expose token logprobs, so calibration uses (a) the verbalized confidence and
(b) agreement across `repeats` independent calls (sampling temperature cannot be set on this model).
Each call costs real money: roughly (prompt_tokens * $0.10 + output_tokens * $0.50) / 1e6 on Haiku 5.5.
"""
import os, sys, json, time
from collections import Counter
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa
import prompts as P
import anthropic

DATA, OUT = sys.argv[1], sys.argv[2]
MODEL = sys.argv[3] if len(sys.argv) > 3 else "claude-haiku-5-5"
VAR = sys.argv[4] if len(sys.argv) > 4 else "p1"
ORDER = sys.argv[5] if len(sys.argv) > 5 else "fwd"
REPEATS = int(sys.argv[6]) if len(sys.argv) > 6 else 3
TASKSEL = sys.argv[7].split(",") if len(sys.argv) > 7 else ["t1", "t2", "t3", "t4", "t5", "t6"]
P.configure(VAR, ORDER)
os.makedirs(OUT, exist_ok=True)
client = anthropic.Anthropic()


def ask(prompt, cands):
    schema = {"type": "object",
              "properties": {"answer": {"type": "string", "enum": cands},
                             "confidence": {"type": "number"}},
              "required": ["answer", "confidence"], "additionalProperties": False}
    t = time.perf_counter()
    resp = client.messages.create(
        model=MODEL, max_tokens=256, system=P.SYS,
        thinking={"type": "disabled"}, output_config={"effort": "low", "format": {"type": "json_schema", "schema": schema}},
        messages=[{"role": "user", "content": prompt + "\nAlso give your confidence from 0 to 1."}])
    dt = time.perf_counter() - t
    if resp.stop_reason == "refusal":
        return None, None, dt, resp.usage
    text = next(b.text for b in resp.content if b.type == "text")
    d = json.loads(text)
    return d["answer"], float(d["confidence"]), dt, resp.usage


RES, PRED = [], {}
for t in TASKSEL:
    try:
        items = load(DATA, t)
    except FileNotFoundError:
        continue
    preds, confs, agree, lats, tin, tout = [], [], [], [], [], []
    for it in items:
        prompt, cands, mp = P.PROMPTS[t](it)
        answers, vc = [], []
        for _ in range(REPEATS):
            a, c, dt, u = ask(prompt, cands)
            lats.append(dt); tin.append(u.input_tokens); tout.append(u.output_tokens)
            if a is not None:
                answers.append(a); vc.append(c)
        if not answers:
            preds.append("__refused__"); confs.append(0.0); agree.append(0.0); continue
        top, k = Counter(answers).most_common(1)[0]
        preds.append(mp[top]); agree.append(k / len(answers)); confs.append(float(np.mean(vc)))
    name = f"hosted:{MODEL}:{VAR}:{ORDER}:x{REPEATS}"
    r = evaluate(t, items, preds, confs, lats, name)
    r["ece_agreement"] = ece(agree, [g == p for g, p in zip([i["label"] for i in items], preds)])
    r["unanimous_rate"] = float(np.mean([a == 1.0 for a in agree]))
    r["tokens_in_mean"], r["tokens_out_mean"] = float(np.mean(tin)), float(np.mean(tout))
    RES.append(r); PRED[f"{t}:{name}"] = {"pred": preds, "conf": confs, "agree": agree}
    print(t, name, f"acc={r['accuracy']:.3f} ece={r['ece']:.3f} unanimous={r['unanimous_rate']:.2f}", flush=True)
tag = f"{MODEL}_{VAR}_{ORDER}"
json.dump(RES, open(os.path.join(OUT, f"hosted_{tag}.json"), "w"), indent=1, default=float)
json.dump(PRED, open(os.path.join(OUT, f"hosted_{tag}_preds.json"), "w"))
