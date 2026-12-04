"""Deterministic rules, classical ML, embeddings, cross-encoders and NLI on the Koinos tasks.

Usage: python -I run_classic.py <data_dir> <out_dir> [tasks=t1,t2,...]
Trained/thresholded methods are evaluated with 5-fold cross-validation (thresholds and
Platt calibration fitted on train folds only). Zero-shot methods use no labels.
"""
import os, sys, json, re, time
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from common import *  # noqa

import torch
torch.set_num_threads(4)
from sklearn.model_selection import StratifiedKFold, KFold
from sklearn.linear_model import LogisticRegression
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

DATA, OUT = sys.argv[1], sys.argv[2]
TASKSEL = sys.argv[3].split(",") if len(sys.argv) > 3 else ["t1", "t2", "t3", "t4", "t5", "t6"]
os.makedirs(OUT, exist_ok=True)
SEED = 0

EMB = ["sentence-transformers/all-MiniLM-L6-v2", "BAAI/bge-small-en-v1.5", "BAAI/bge-base-en-v1.5"]
CE = ["cross-encoder/ms-marco-MiniLM-L6-v2", "BAAI/bge-reranker-base"]
NLI3 = "cross-encoder/nli-deberta-v3-small"
ZS = "MoritzLaurer/deberta-v3-base-zeroshot-v2.0-c"

_cache = {}


def short(m):
    return m.split("/")[-1]


def emb_model(name):
    if name not in _cache:
        from sentence_transformers import SentenceTransformer
        _cache[name] = SentenceTransformer(name, device="cpu")
    return _cache[name]


def ce_model(name):
    if name not in _cache:
        from sentence_transformers import CrossEncoder
        _cache[name] = CrossEncoder(name, device="cpu")
    return _cache[name]


def zs_model(name):
    if name not in _cache:
        from transformers import AutoTokenizer, AutoModelForSequenceClassification
        tok = AutoTokenizer.from_pretrained(name)
        mdl = AutoModelForSequenceClassification.from_pretrained(name).eval()
        _cache[name] = (tok, mdl)
    return _cache[name]


EMBCACHE = {}


def encode(name, texts):
    m = emb_model(name)
    need = [t for t in dict.fromkeys(texts) if (name, t) not in EMBCACHE]
    if need:
        v = m.encode(need, batch_size=32, normalize_embeddings=True, show_progress_bar=False)
        for t, e in zip(need, v):
            EMBCACHE[(name, t)] = e
    return np.stack([EMBCACHE[(name, t)] for t in texts])


def cos(name, a, b):
    A, B = encode(name, a), encode(name, b)
    return (A * B).sum(1)


def ce_scores(name, pairs):
    m = ce_model(name)
    s = m.predict(pairs, batch_size=32, show_progress_bar=False)
    s = np.asarray(s, float)
    if s.ndim == 1 and (s.min() < 0 or s.max() > 1):
        s = 1 / (1 + np.exp(-s))
    return s


def nli3_probs(pairs):
    """Returns array [n,3] in order (contradiction, entailment, neutral) via config id2label."""
    m = ce_model(NLI3)
    logits = np.asarray(m.predict(pairs, batch_size=32, show_progress_bar=False, apply_softmax=False), float)
    p = np.exp(logits - logits.max(1, keepdims=True)); p /= p.sum(1, keepdims=True)
    id2 = {int(k): v.lower() for k, v in m.model.config.id2label.items()}
    order = [next(i for i, l in id2.items() if l.startswith(x)) for x in ("contradiction", "entailment", "neutral")]
    return p[:, order]


def zs_entail(premises, hyps, bs=16):
    tok, mdl = zs_model(ZS)
    id2 = {int(k): v.lower() for k, v in mdl.config.id2label.items()}
    ent = next(i for i, l in id2.items() if l.startswith("entail"))
    out = []
    with torch.inference_mode():
        for i in range(0, len(premises), bs):
            enc = tok(premises[i:i + bs], hyps[i:i + bs], truncation=True, max_length=512, padding=True, return_tensors="pt")
            lg = mdl(**enc).logits
            out.append(torch.softmax(lg, -1)[:, ent].numpy())
    return np.concatenate(out)


# ---------- CV helpers ----------
def folds(y, strat=True):
    y = np.asarray(y)
    if strat and min(np.unique(y, return_counts=True)[1]) >= 5:
        return list(StratifiedKFold(5, shuffle=True, random_state=SEED).split(np.zeros(len(y)), y))
    return list(KFold(5, shuffle=True, random_state=SEED).split(np.zeros(len(y))))


def cv_threshold(score, ybin):
    """Binary: choose threshold maximizing train accuracy; Platt-calibrate on train. Returns preds(bool), prob."""
    score = np.asarray(score, float); ybin = np.asarray(ybin, bool)
    pred = np.zeros(len(score), bool); prob = np.zeros(len(score))
    for tr, te in folds(ybin.astype(int)):
        s, y = score[tr], ybin[tr]
        cand = np.unique(s)
        cand = np.concatenate([[cand[0] - 1e-6], (cand[:-1] + cand[1:]) / 2, [cand[-1] + 1e-6]])
        accs = [((s >= c) == y).mean() for c in cand]
        thr = cand[int(np.argmax(accs))]
        pred[te] = score[te] >= thr
        lr = LogisticRegression().fit(s.reshape(-1, 1), y)
        prob[te] = lr.predict_proba(score[te].reshape(-1, 1))[:, 1]
    conf = np.where(pred, prob, 1 - prob)
    return pred, conf


def cv_two_thresholds(score, y, hi_label, mid_label, lo_label):
    score = np.asarray(score, float); y = np.asarray(y)
    pred = np.empty(len(y), object)
    qs = np.quantile(score, np.linspace(0.02, 0.98, 30))
    for tr, te in folds(y):
        best, bp = -1, None
        for a in qs:
            for b in qs:
                if b > a:
                    continue
                p = np.where(score[tr] >= a, hi_label, np.where(score[tr] >= b, mid_label, lo_label))
                acc = (p == y[tr]).mean()
                if acc > best:
                    best, bp = acc, (a, b)
        a, b = bp
        pred[te] = np.where(score[te] >= a, hi_label, np.where(score[te] >= b, mid_label, lo_label))
    return list(pred)


def cv_lr(X, y, C=1.0):
    X = np.asarray(X, float); y = np.asarray(y)
    pred = np.empty(len(y), object); conf = np.zeros(len(y))
    for tr, te in folds(y):
        clf = make_pipeline(StandardScaler(), LogisticRegression(C=C, max_iter=2000))
        clf.fit(X[tr], y[tr])
        p = clf.predict_proba(X[te])
        pred[te] = clf.classes_[p.argmax(1)]
        conf[te] = p.max(1)
    return list(pred), conf


def cv_text_lr(texts, y):
    y = np.asarray(y); texts = np.asarray(texts, object)
    pred = np.empty(len(y), object); conf = np.zeros(len(y))
    for tr, te in folds(y):
        vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, min_df=1)
        Xtr = vec.fit_transform(texts[tr]); Xte = vec.transform(texts[te])
        clf = LogisticRegression(C=10, max_iter=3000).fit(Xtr, y[tr])
        p = clf.predict_proba(Xte)
        pred[te] = clf.classes_[p.argmax(1)]; conf[te] = p.max(1)
    return list(pred), conf


def kw_overlap(a, b):
    return len(set(toks(a)) & set(toks(b)))


def tfidf_cos(a_list, b_list):
    vec = TfidfVectorizer(sublinear_tf=True).fit(list(a_list) + list(b_list))
    A, B = vec.transform(a_list), vec.transform(b_list)
    return np.asarray((A.multiply(B)).sum(1)).ravel() / (
        np.sqrt(np.asarray(A.multiply(A).sum(1)).ravel() * np.asarray(B.multiply(B).sum(1)).ravel()) + 1e-9)


RESULTS = []
PREDS = {}


def record(task, items, name, preds, conf=None):
    r = evaluate(task, items, [str(p) for p in preds], conf, None, name)
    RESULTS.append(r)
    PREDS[f"{task}:{name}"] = {"pred": [str(p) for p in preds],
                               "conf": None if conf is None else [float(c) for c in conf]}
    print(f"{task:3} {name:42} acc={r['accuracy']:.3f} macroF1={r['macro_f1']:.3f}"
          + (f" P+={r.get('pos_precision', 0):.2f} R+={r.get('pos_recall', 0):.2f}" if 'pos_precision' in r else "")
          + (f" ECE={r['ece']:.3f}" if r.get('ece') is not None else ""), flush=True)


# ---------- tasks ----------
def run_t1(items):
    y = [it["label"] for it in items]
    yb = np.array([l == "activate" for l in y])
    feats_base = []
    msgs, descs = [], []
    for it in items:
        msg, desc, agent = t1_parts(it)
        m = it["message"]
        tgt = it["target_agent"]
        ment = m.get("mentions") or []
        rep = m.get("reply_to")
        explicit = tgt in ment or rep == tgt
        other = any(a != tgt for a in ment) or (rep is not None and rep != tgt)
        feats_base.append((explicit, other))
        msgs.append(msg); descs.append(desc)
    explicit = np.array([f[0] for f in feats_base]); other = np.array([f[1] for f in feats_base])
    # R0: explicit only
    record("t1", items, "rules:explicit_mention_or_reply", np.where(explicit, "activate", "stay_quiet"))
    # R1: explicit, else keyword overlap with role if nobody else addressed
    kw = np.array([kw_overlap(a, b) for a, b in zip(msgs, descs)])
    record("t1", items, "rules:explicit+keyword_overlap",
           np.where(explicit | (~other & (kw >= 1)), "activate", "stay_quiet"))

    def all_agent_scores(scorer):
        # score message against every agent in its room, return target score, margin vs best other, is_top
        tgt_s, margin, top = [], [], []
        pairs, idx = [], []
        for i, it in enumerate(items):
            for a in it["room"]["agents"]:
                pairs.append((it["message"]["text"], agent_desc(a))); idx.append((i, a["id"]))
        s = scorer(pairs)
        per = {}
        for (i, aid), v in zip(idx, s):
            per.setdefault(i, {})[aid] = v
        for i, it in enumerate(items):
            d = per[i]; t = d[it["target_agent"]]
            others = [v for k, v in d.items() if k != it["target_agent"]]
            mo = max(others) if others else 0.0
            tgt_s.append(t); margin.append(t - mo); top.append(float(t >= mo))
        return np.array(tgt_s), np.array(margin), np.array(top)

    for em in EMB:
        sc = lambda pairs, em=em: cos(em, [p[0] for p in pairs], [p[1] for p in pairs])
        s, mg, top = all_agent_scores(sc)
        # hybrid: explicit -> activate; other addressed -> quiet; else threshold (CV) on score
        pred_thr, conf_thr = cv_threshold(s, yb)
        pred = np.where(explicit, True, np.where(other, False, pred_thr))
        record("t1", items, f"hybrid:rules+emb_threshold[{short(em)}]", np.where(pred, "activate", "stay_quiet"), conf_thr)
        X = np.column_stack([explicit, other, s, mg, top, kw])
        p, c = cv_lr(X, y)
        record("t1", items, f"hybrid:rules+emb_LR[{short(em)}]", p, c)
    for cm in CE:
        sc = lambda pairs, cm=cm: ce_scores(cm, pairs)
        s, mg, top = all_agent_scores(sc)
        X = np.column_stack([explicit, other, s, mg, top, kw])
        p, c = cv_lr(X, y)
        record("t1", items, f"hybrid:rules+crossenc_LR[{short(cm)}]", p, c)
    # zero-shot NLI: hypothesis per agent
    def zs_scorer(pairs):
        return zs_entail([p[0] for p in pairs], [f"This message asks {p[1].split(':')[0]} to respond or act." for p in pairs])
    s, mg, top = all_agent_scores(zs_scorer)
    pred = np.where(explicit, True, np.where(other, False, s >= 0.5))
    conf = np.where(pred, s, 1 - s)
    record("t1", items, "hybrid:rules+nli_zeroshot@0.5", np.where(pred, "activate", "stay_quiet"), conf)
    X = np.column_stack([explicit, other, s, mg, top, kw])
    p, c = cv_lr(X, y)
    record("t1", items, "hybrid:rules+nli_zeroshot_LR", p, c)


def run_t2(items):
    y = [it["label"] for it in items]; yb = np.array([l == "relevant" for l in y])
    ev, td = zip(*[t2_parts(it) for it in items])
    aw = [it["target"].get("active_work") or [] for it in items]
    kw = np.array([kw_overlap(a, b) for a, b in zip(ev, td)])
    p, c = cv_threshold(kw, yb)
    record("t2", items, "rules:keyword_overlap_threshold", np.where(p, "relevant", "not_relevant"), c)
    tc = tfidf_cos(ev, td)
    p, c = cv_threshold(tc, yb)
    record("t2", items, "lexical:tfidf_cosine_threshold", np.where(p, "relevant", "not_relevant"), c)
    feats = [kw, tc]
    for em in EMB:
        s1 = cos(em, list(ev), list(td))
        s2 = np.array([max(cos(em, [e] * len(a), a)) if a else -1 for e, a in zip(ev, aw)])
        s = np.maximum(s1, s2)
        p, c = cv_threshold(s, yb)
        record("t2", items, f"emb:cosine_threshold[{short(em)}]", np.where(p, "relevant", "not_relevant"), c)
        feats += [s1, s2]
    for cm in CE:
        s = ce_scores(cm, list(zip(ev, td)))
        p, c = cv_threshold(s, yb)
        record("t2", items, f"crossenc:threshold[{short(cm)}]", np.where(p, "relevant", "not_relevant"), c)
        feats.append(s)
    hyp = [f"This affects the work of {it['target']['name']}." for it in items]
    prem = [f"{e} (Context: {t})" for e, t in zip(ev, td)]
    s = zs_entail(prem, hyp)
    record("t2", items, "nli:zeroshot@0.5", np.where(s >= 0.5, "relevant", "not_relevant"), np.where(s >= 0.5, s, 1 - s))
    p, c = cv_threshold(s, yb)
    record("t2", items, "nli:zeroshot_threshold", np.where(p, "relevant", "not_relevant"), c)
    feats.append(s)
    p, c = cv_lr(np.column_stack(feats), y)
    record("t2", items, "hybrid:all_features_LR", p, c)


T3_RULES = [
    ("decision", r"\b(approved|decided|decision|we('| a)re going with|going with|let'?s go with|final(ly|ized)?|locked in|confirmed|ship it|scratch that|we('| wi)ll use|sticking with)\b"),
    ("request", r"(^|\s)@\w+|\b(can|could|would) (you|someone|somebody|anyone)\b|\bplease\b|\bpls\b|\bcan u\b|\b(need|want) (you|someone) to\b"),
    ("proposal", r"\b(what if|maybe|how about|we could|could we|should we|suggest|propose|idea:|alternatively|option)\b"),
    ("status_update", r"\b(done|deployed|merged|finished|fixed|blocked|shipped|is (up|down|live)|now on|completed|failing|passed|in progress)\b"),
    ("question", r"\?\s*$|^(what|which|where|when|who|why|how|is|are|does|do)\b"),
]


def t3_rule(text):
    t = text.lower()
    for lab, rx in T3_RULES:
        if re.search(rx, t):
            return lab
    return "chatter"


T3_HYP = {
    "decision": "The speaker is announcing a final decision or approval.",
    "proposal": "The speaker is suggesting an option without committing to it.",
    "status_update": "The speaker is reporting progress, a completed step, a change of state, or a blocker.",
    "request": "The speaker is asking someone to do a task.",
    "question": "The speaker is asking for information.",
    "chatter": "This is social chatter, a joke, thanks, or an acknowledgement.",
}


def run_t3(items):
    y = [it["label"] for it in items]
    texts = [t3_text(it) for it in items]
    record("t3", items, "rules:regex_cascade", [t3_rule(t) for t in texts])
    p, c = cv_text_lr(texts, y)
    record("t3", items, "classical:tfidf_LR(5fold)", p, c)
    for em in EMB:
        X = encode(em, texts)
        p, c = cv_lr(X, y, C=1.0)
        record("t3", items, f"emb:frozen_LR(5fold)[{short(em)}]", p, c)
    labs = list(T3_HYP)
    prem = [t for t in texts for _ in labs]
    hyp = [T3_HYP[l] for _ in texts for l in labs]
    s = zs_entail(prem, hyp).reshape(len(texts), len(labs))
    pr = s / s.sum(1, keepdims=True)
    record("t3", items, "nli:zeroshot_argmax", [labs[i] for i in s.argmax(1)], pr.max(1))
    # with context
    texts_c = [t3_text(it, True) for it in items]
    p, c = cv_lr(encode(EMB[1], texts_c), y)
    record("t3", items, f"emb:frozen_LR_with_context(5fold)[{short(EMB[1])}]", p, c)


NEG = re.compile(r"\b(not|no|never|don'?t|doesn'?t|won'?t|without|stop|instead|drop|remove|skip)\b", re.I)
NUM = re.compile(r"\d+")


def run_t4(items):
    y = [it["label"] for it in items]; yb = np.array([l == "conflicts" for l in y])
    es, ns = zip(*[t4_parts(it) for it in items])
    kw = np.array([kw_overlap(a, b) for a, b in zip(es, ns)])
    numdiff = np.array([float(bool(set(NUM.findall(a)) and set(NUM.findall(b)) and set(NUM.findall(a)) != set(NUM.findall(b)))) for a, b in zip(es, ns)])
    negdiff = np.array([float(bool(NEG.search(a)) != bool(NEG.search(b))) for a, b in zip(es, ns)])
    # rules baseline
    pred = np.where((kw >= 2) & ((numdiff > 0) | (negdiff > 0)), "conflicts", np.where(kw >= 1, "consistent", "unrelated"))
    record("t4", items, "rules:overlap+negation/number_mismatch", pred)
    P = nli3_probs(list(zip(es, ns)))  # contradiction, entailment, neutral
    P2 = nli3_probs(list(zip(ns, es)))
    sim = cos(EMB[1], list(es), list(ns))
    # mapping: contradiction argmax -> conflicts; else related by sim threshold (CV) -> consistent / unrelated
    rel_pred, _ = cv_threshold(sim, np.array([l != "unrelated" for l in y]))
    contra = (P[:, 0] > P[:, 1]) & (P[:, 0] > P[:, 2])
    pred = np.where(contra, "conflicts", np.where(rel_pred, "consistent", "unrelated"))
    record("t4", items, "nli:deberta-v3-small_contradiction+emb_relatedness", pred)
    p, c = cv_threshold(np.maximum(P[:, 0], P2[:, 0]), yb)
    pred = np.where(p, "conflicts", np.where(rel_pred, "consistent", "unrelated"))
    record("t4", items, "nli:bidirectional_contradiction_threshold+emb", pred)
    zs = zs_entail(list(ns), [f"This contradicts the following: {e}" for e in es])
    pred = np.where(zs >= 0.5, "conflicts", np.where(rel_pred, "consistent", "unrelated"))
    record("t4", items, "nli:zeroshot_v2c@0.5+emb", pred)
    X = np.column_stack([P, P2, sim, kw, numdiff, negdiff, zs])
    p, c = cv_lr(X, y)
    record("t4", items, "hybrid:nli+emb+rules_LR(5fold)", p, c)
    for em in EMB[:2]:
        A, B = encode(em, list(es)), encode(em, list(ns))
        X = np.column_stack([A * B, np.abs(A - B)])
        p, c = cv_lr(X, y, C=0.5)
        record("t4", items, f"emb:pair_LR(5fold)[{short(em)}]", p, c)


def run_t5(items):
    y = [it["label"] for it in items]
    ex, nw = zip(*[t5_parts(it) for it in items])
    tc = tfidf_cos(ex, nw)
    record("t5", items, "lexical:tfidf_two_thresholds", cv_two_thresholds(tc, y, "duplicate", "overlapping", "distinct"))
    feats = [tc]
    for em in EMB:
        s = cos(em, list(ex), list(nw))
        record("t5", items, f"emb:cosine_two_thresholds[{short(em)}]", cv_two_thresholds(s, y, "duplicate", "overlapping", "distinct"))
        feats.append(s)
    s = ce_scores(CE[1], list(zip(ex, nw)))
    record("t5", items, f"crossenc:two_thresholds[{short(CE[1])}]", cv_two_thresholds(s, y, "duplicate", "overlapping", "distinct"))
    feats.append(s)
    P = nli3_probs(list(zip(ex, nw))); P2 = nli3_probs(list(zip(nw, ex)))
    bi = np.minimum(P[:, 1], P2[:, 1])
    record("t5", items, "nli:bidirectional_entailment_two_thresholds", cv_two_thresholds(bi, y, "duplicate", "overlapping", "distinct"))
    feats += [P[:, 0], P[:, 1], P2[:, 0], P2[:, 1]]
    p, c = cv_lr(np.column_stack(feats), y)
    record("t5", items, "hybrid:lexical+emb+ce+nli_LR(5fold)", p, c)


def run_t6(items):
    y = [it["label"] for it in items]
    texts = [it["text"] for it in items]
    # keyword
    pred = []
    for it in items:
        t, teams = t6_parts(it)
        ov = [kw_overlap(t, d) for _, d in teams]
        pred.append(teams[int(np.argmax(ov))][0] if max(ov) > 0 else "none")
    record("t6", items, "rules:keyword_overlap_argmax", pred)

    def argmax_with_none(scorer, name, zero_shot_thr=None):
        best, bestname, ord_ = [], [], []
        for it in items:
            t, teams = t6_parts(it)
            s = scorer([(t, d) for _, d in teams])
            i = int(np.argmax(s)); best.append(float(s[i])); bestname.append(teams[i][0])
            srt = np.sort(s)[::-1]; ord_.append(float(srt[0] - (srt[1] if len(srt) > 1 else 0)))
        best = np.array(best)
        isnone = np.array([l == "none" for l in y])
        if zero_shot_thr is None:
            # CV threshold on best score to decide "none"
            notnone_pred, conf = cv_threshold(best, ~isnone)
        else:
            notnone_pred = best >= zero_shot_thr; conf = None
        pred = [bn if nn else "none" for bn, nn in zip(bestname, notnone_pred)]
        record("t6", items, name, pred, None)
        return best, ord_

    for em in EMB:
        argmax_with_none(lambda pairs, em=em: cos(em, [p[0] for p in pairs], [p[1] for p in pairs]),
                         f"emb:argmax+none_threshold[{short(em)}]")
    for cm in CE:
        argmax_with_none(lambda pairs, cm=cm: ce_scores(cm, pairs), f"crossenc:argmax+none_threshold[{short(cm)}]")
    argmax_with_none(lambda pairs: zs_entail([p[0] for p in pairs],
                                             [f"This request should be handled by the team responsible for {p[1].split(': ', 1)[1]}." for p in pairs]),
                     "nli:zeroshot_argmax+none@0.5", zero_shot_thr=0.5)
    argmax_with_none(lambda pairs: zs_entail([p[0] for p in pairs],
                                             [f"This request should be handled by the team responsible for {p[1].split(': ', 1)[1]}." for p in pairs]),
                     "nli:zeroshot_argmax+none_threshold")


RUN = {"t1": run_t1, "t2": run_t2, "t3": run_t3, "t4": run_t4, "t5": run_t5, "t6": run_t6}
for t in TASKSEL:
    try:
        items = load(DATA, t)
    except FileNotFoundError:
        print("missing", t); continue
    t0 = time.time()
    RUN[t](items)
    print(f"--- {t} done in {time.time() - t0:.1f}s", flush=True)
json.dump(RESULTS, open(os.path.join(OUT, "classic_results.json"), "w"), indent=1, default=float)
json.dump(PREDS, open(os.path.join(OUT, "classic_preds.json"), "w"))
