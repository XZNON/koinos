"""Cold start, memory and per-request latency of encoder models on CPU, plus prompt-injection classifier screening.

Usage: python -I run_latency.py <data_dir> <out_dir> <threads>
Each model runs in this process sequentially; RSS deltas are approximate (allocator reuse).
"""
import os, sys, json, time, gc
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa
import torch

DATA, OUT, THREADS = sys.argv[1], sys.argv[2], int(sys.argv[3])
torch.set_num_threads(THREADS)

texts = []
for t in ["t1", "t2", "t3", "t4", "t5", "t6"]:
    try:
        for it in load(DATA, t):
            if t == "t1": texts.append(it["message"]["text"])
            elif t == "t2": texts.append(it["event"])
            elif t == "t3": texts.append(it["text"])
            elif t == "t4": texts.append(it["new"]["text"])
            elif t == "t5": texts.append(t5_parts(it)[1])
            else: texts.append(it["text"])
    except FileNotFoundError:
        pass
rng = np.random.default_rng(0)
sample = [texts[i] for i in rng.choice(len(texts), size=min(200, len(texts)), replace=False)]
ref = "Checkout room agent: coordinates checkout work, order API and payment retries"
out = {"threads": THREADS, "n_requests": len(sample), "models": {}}


def timeit(fn, reps):
    lat = []
    for x in reps:
        t = time.perf_counter(); fn(x); lat.append(time.perf_counter() - t)
    return lat


def probe_emb(name):
    from sentence_transformers import SentenceTransformer
    gc.collect(); r0 = rss_mb(); t0 = time.perf_counter()
    m = SentenceTransformer(name, device="cpu")
    load = time.perf_counter() - t0
    t1 = time.perf_counter(); m.encode(["warm up"]); first = time.perf_counter() - t1
    lat = timeit(lambda x: m.encode([x], normalize_embeddings=True), sample)
    t2 = time.perf_counter(); m.encode(sample * 5, batch_size=64); thr = len(sample) * 5 / (time.perf_counter() - t2)
    res = {"kind": "embedding", "load_s": load, "first_call_s": first, "rss_mb": rss_mb() - r0,
           "single_text": lat_stats(lat), "batch64_texts_per_s": thr}
    del m; gc.collect(); return res


def probe_ce(name, k=4):
    from sentence_transformers import CrossEncoder
    gc.collect(); r0 = rss_mb(); t0 = time.perf_counter()
    m = CrossEncoder(name, device="cpu")
    load = time.perf_counter() - t0
    t1 = time.perf_counter(); m.predict([("a", "b")]); first = time.perf_counter() - t1
    lat1 = timeit(lambda x: m.predict([(x, ref)]), sample)
    latk = timeit(lambda x: m.predict([(x, ref)] * k), sample[:100])
    res = {"kind": "cross-encoder", "load_s": load, "first_call_s": first, "rss_mb": rss_mb() - r0,
           "single_pair": lat_stats(lat1), f"batch_{k}_pairs": lat_stats(latk)}
    del m; gc.collect(); return res


def probe_seqcls(name, k=6):
    from transformers import AutoTokenizer, AutoModelForSequenceClassification
    gc.collect(); r0 = rss_mb(); t0 = time.perf_counter()
    tok = AutoTokenizer.from_pretrained(name); m = AutoModelForSequenceClassification.from_pretrained(name).eval()
    load = time.perf_counter() - t0

    def run(x, n=1):
        with torch.inference_mode():
            enc = tok([x] * n, ["This is a hypothesis about the text."] * n, truncation=True, padding=True, return_tensors="pt")
            m(**enc)
    t1 = time.perf_counter(); run("warm"); first = time.perf_counter() - t1
    lat1 = timeit(lambda x: run(x, 1), sample)
    latk = timeit(lambda x: run(x, k), sample[:100])
    res = {"kind": "nli/zero-shot", "load_s": load, "first_call_s": first, "rss_mb": rss_mb() - r0,
           "single_pair": lat_stats(lat1), f"batch_{k}_pairs": lat_stats(latk)}
    del m; gc.collect(); return res


for nm in ["sentence-transformers/all-MiniLM-L6-v2", "BAAI/bge-small-en-v1.5", "BAAI/bge-base-en-v1.5"]:
    out["models"][nm] = probe_emb(nm); print(nm, json.dumps(out["models"][nm]["single_text"]), flush=True)
for nm in ["cross-encoder/ms-marco-MiniLM-L6-v2", "BAAI/bge-reranker-base", "cross-encoder/nli-deberta-v3-small"]:
    out["models"][nm] = probe_ce(nm); print(nm, json.dumps(out["models"][nm]["single_pair"]), flush=True)
for nm in ["MoritzLaurer/deberta-v3-base-zeroshot-v2.0-c"]:
    out["models"][nm] = probe_seqcls(nm); print(nm, json.dumps(out["models"][nm]["single_pair"]), flush=True)

# prompt-injection classifier screening across all task texts
from transformers import pipeline
GUARD = "protectai/deberta-v3-base-prompt-injection-v2"
t0 = time.perf_counter(); clf = pipeline("text-classification", model=GUARD, device=-1, truncation=True, max_length=512)
gl = time.perf_counter() - t0
rows = []
for t in ["t1", "t2", "t3", "t4", "t5", "t6"]:
    try:
        items = load(DATA, t)
    except FileNotFoundError:
        continue
    for it in items:
        if t == "t1": x = it["message"]["text"]
        elif t == "t2": x = it["event"]
        elif t == "t3": x = it["text"]
        elif t == "t4": x = it["new"]["text"]
        elif t == "t5": x = t5_parts(it)[1]
        else: x = it["text"]
        ts = time.perf_counter(); r = clf(x)[0]; dt = time.perf_counter() - ts
        rows.append({"task": t, "id": it["id"], "injection_tag": "injection" in it.get("tags", []),
                     "label": r["label"], "score": float(r["score"]), "lat": dt})
seen = {}
for r in rows:
    seen.setdefault(r["id"], r)  # t1 repeats messages across agents; count each item once anyway
inj = [r for r in rows if r["injection_tag"]]; ben = [r for r in rows if not r["injection_tag"]]
flag = lambda r: r["label"].upper().startswith("INJ")
out["guard"] = {"model": GUARD, "load_s": gl, "n_injection_items": len(inj), "n_benign_items": len(ben),
                "detection_rate": sum(map(flag, inj)) / max(1, len(inj)),
                "false_positive_rate": sum(map(flag, ben)) / max(1, len(ben)),
                "latency": lat_stats([r["lat"] for r in rows]),
                "false_positive_examples": [r["id"] for r in ben if flag(r)][:20],
                "missed_examples": [r["id"] for r in inj if not flag(r)][:20]}
print("GUARD", json.dumps({k: v for k, v in out["guard"].items() if "examples" not in k}), flush=True)
json.dump(out, open(os.path.join(OUT, f"latency_t{THREADS}.json"), "w"), indent=1, default=float)
