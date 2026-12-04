import sys
"""Shared loading, text rendering, metrics and timing for the Koinos intelligence experiments."""
import json, math, os, re, time, statistics
from collections import Counter, defaultdict
import numpy as np

TASKS = {
    "t1": ("t1_activation.jsonl", ["activate", "stay_quiet"]),
    "t2": ("t2_relevance.jsonl", ["relevant", "not_relevant"]),
    "t3": ("t3_message_type.jsonl", ["decision", "proposal", "status_update", "request", "question", "chatter"]),
    "t4": ("t4_conflict.jsonl", ["conflicts", "consistent", "unrelated"]),
    "t5": ("t5_duplicate.jsonl", ["duplicate", "overlapping", "distinct"]),
    "t6": ("t6_routing.jsonl", None),  # per-item label set = team names + none
}
POSITIVE = {"t1": "activate", "t2": "relevant", "t4": "conflicts", "t5": "duplicate"}


def load(data_dir, task):
    path = os.path.join(data_dir, TASKS[task][0])
    items = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                items.append(json.loads(line))
    return items


def labels_for(task, item):
    if task == "t6":
        return [t["name"] for t in item["teams"]] + ["none"]
    return TASKS[task][1]


# ---------- text rendering ----------
def agent_desc(agent):
    return f"{agent['name']}: {agent['role']}"


def t1_parts(it):
    agent = next(a for a in it["room"]["agents"] if a["id"] == it["target_agent"])
    return it["message"]["text"], agent_desc(agent), agent


def t2_parts(it):
    tg = it["target"]
    aw = tg.get("active_work") or []
    tdesc = f"{tg['name']}: {tg.get('description', '')}" + (f" Active work: {'; '.join(aw)}." if aw else "")
    return it["event"], tdesc


def t3_text(it, with_context=False):
    t = it["text"]
    if with_context and it.get("context"):
        ctx = " | ".join(f"{c['author']}: {c['text']}" for c in it["context"])
        t = f"[context: {ctx}] {it['speaker']['name']}: {t}"
    return t


def t4_parts(it):
    return it["established"]["text"], it["new"]["text"]


def t5_parts(it):
    e, n = it["existing"], it["new"]
    return f"{e['title']}. {e.get('description', '')}", f"{n['title']}. {n.get('description', '')}"


def t6_parts(it):
    return it["text"], [(t["name"], f"{t['name']}: {t['remit']}") for t in it["teams"]]


# ---------- metrics ----------
def wilson(k, n, z=1.96):
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    c = p + z * z / (2 * n)
    r = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return ((c - r) / d, (c + r) / d)


def prf(gold, pred, labels):
    out = {}
    for l in labels:
        tp = sum(1 for g, p in zip(gold, pred) if g == l and p == l)
        fp = sum(1 for g, p in zip(gold, pred) if g != l and p == l)
        fn = sum(1 for g, p in zip(gold, pred) if g == l and p != l)
        P = tp / (tp + fp) if tp + fp else 0.0
        R = tp / (tp + fn) if tp + fn else 0.0
        F = 2 * P * R / (P + R) if P + R else 0.0
        out[l] = {"p": P, "r": R, "f1": F, "support": sum(1 for g in gold if g == l)}
    return out


def ece(conf, correct, bins=10):
    conf = np.asarray(conf, float); correct = np.asarray(correct, float)
    if len(conf) == 0:
        return None
    edges = np.linspace(0, 1, bins + 1)
    e = 0.0
    for i in range(bins):
        m = (conf > edges[i]) & (conf <= edges[i + 1]) if i else (conf >= 0) & (conf <= edges[1])
        if m.sum():
            e += m.mean() * abs(conf[m].mean() - correct[m].mean())
    return float(e)


def selective(conf, correct, targets=(0.9, 0.95, 0.98)):
    """For each target accuracy, the max coverage achievable by thresholding confidence."""
    conf = np.asarray(conf, float); correct = np.asarray(correct, float)
    order = np.argsort(-conf)
    cs = np.cumsum(correct[order]) / np.arange(1, len(conf) + 1)
    res = {}
    for t in targets:
        ok = np.where(cs >= t)[0]
        res[str(t)] = float((ok.max() + 1) / len(conf)) if len(ok) else 0.0
    return res


def evaluate(task, items, preds, conf=None, latencies=None, name=""):
    gold = [it["label"] for it in items]
    labels = sorted(set(gold) | set(preds)) if task == "t6" else TASKS[task][1]
    n = len(gold)
    correct = [g == p for g, p in zip(gold, preds)]
    k = sum(correct)
    res = {"method": name, "task": task, "n": n, "accuracy": k / n, "acc_ci95": wilson(k, n)}
    per = prf(gold, preds, labels)
    if task != "t6":
        res["per_class"] = per
    res["macro_f1"] = float(np.mean([v["f1"] for l, v in per.items() if v["support"] > 0]))
    if task in POSITIVE:
        pos = POSITIVE[task]
        tp = sum(1 for g, p in zip(gold, preds) if g == pos and p == pos)
        fp = sum(1 for g, p in zip(gold, preds) if g != pos and p == pos)
        fn = sum(1 for g, p in zip(gold, preds) if g == pos and p != pos)
        res["binary_positive"] = pos
        res["pos_precision"] = tp / (tp + fp) if tp + fp else 0.0
        res["pos_recall"] = tp / (tp + fn) if tp + fn else 0.0
        res["false_pos"] = fp
        res["false_neg"] = fn
    # slices
    sl = defaultdict(list)
    for it, c in zip(items, correct):
        sl["difficulty:" + it.get("difficulty", "?")].append(c)
        for t in it.get("tags", []):
            sl["tag:" + t].append(c)
        sl["ambiguous:" + str(bool(it.get("ambiguous")))].append(c)
    res["slices"] = {s: {"n": len(v), "acc": sum(v) / len(v)} for s, v in sorted(sl.items())}
    if conf is not None:
        res["ece"] = ece(conf, correct)
        res["selective_coverage_at_acc"] = selective(conf, correct)
    if latencies:
        res["latency_ms"] = lat_stats(latencies)
    return res


def lat_stats(lat_s):
    a = np.asarray(lat_s) * 1000
    return {"p50": float(np.percentile(a, 50)), "p95": float(np.percentile(a, 95)),
            "p99": float(np.percentile(a, 99)), "mean": float(a.mean()), "n": int(len(a))}


def rss_mb():
    """Resident set size in MB without third-party packages (Windows: working set; POSIX: ru_maxrss)."""
    try:
        import psutil
        return psutil.Process().memory_info().rss / 1e6
    except ImportError:
        pass
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes

        class PMC(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                        ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                        ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
        c = PMC(); c.cb = ctypes.sizeof(PMC)
        k = ctypes.WinDLL("kernel32"); psapi = ctypes.WinDLL("psapi")
        k.GetCurrentProcess.restype = wintypes.HANDLE
        psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
        psapi.GetProcessMemoryInfo(k.GetCurrentProcess(), ctypes.byref(c), c.cb)
        return c.WorkingSetSize / 1e6
    import resource
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e3


class Timer:
    def __enter__(self):
        self.t = time.perf_counter(); return self

    def __exit__(self, *a):
        self.s = time.perf_counter() - self.t


STOP = set("""a an the and or of to in on for with at by from is are was were be been it this that these those
i you he she we they me my our your their us them its as if then so but not no do does did have has had can could
would should will just about into over than too very can't don't isn't it's i'm we're you're lets let's ok okay""".split())


def toks(s):
    return [w for w in re.findall(r"[a-z0-9_#\-]+", s.lower()) if w not in STOP and len(w) > 1]
