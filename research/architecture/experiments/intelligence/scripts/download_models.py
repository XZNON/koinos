"""Download candidate models into an isolated HF cache. Safetensors/tokenizer/config only."""
import os, sys, time, json
from huggingface_hub import snapshot_download, HfApi

MODELS = [
    # embeddings
    "sentence-transformers/all-MiniLM-L6-v2",
    "BAAI/bge-small-en-v1.5",
    "BAAI/bge-base-en-v1.5",
    # cross-encoders / rerankers
    "cross-encoder/ms-marco-MiniLM-L6-v2",
    "BAAI/bge-reranker-base",
    # NLI / zero-shot
    "cross-encoder/nli-deberta-v3-small",
    "MoritzLaurer/deberta-v3-base-zeroshot-v2.0-c",
    "MoritzLaurer/deberta-v3-base-zeroshot-v2.0",
    # prompt-injection classifier
    "protectai/deberta-v3-base-prompt-injection-v2",
    # small LMs
    "Qwen/Qwen3-0.6B",
    "Qwen/Qwen3-1.7B",
]
ALLOW = ["*.json", "*.safetensors", "*.txt", "*.model", "tokenizer*", "vocab*", "merges*",
         "sentencepiece*", "spm*", "modules.json", "1_Pooling/*", "*.py.disabled"]
api = HfApi()
out = {}
for m in MODELS:
    t = time.time()
    try:
        info = api.model_info(m)
        lic = (info.card_data or {}).get("license") if info.card_data else None
        files = [s.rfilename for s in info.siblings]
        has_st = any(f.endswith(".safetensors") for f in files)
        if not has_st:
            out[m] = {"status": "skipped_no_safetensors", "license": lic}
            print(m, "SKIP no safetensors", flush=True)
            continue
        p = snapshot_download(m, allow_patterns=ALLOW)
        size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(p) for f in fs)
        out[m] = {"status": "ok", "path": p, "license": lic, "gated": info.gated, "bytes": size,
                  "seconds": round(time.time() - t, 1)}
        print(m, "OK", lic, round(size / 1e6, 1), "MB", flush=True)
    except Exception as e:
        out[m] = {"status": "error", "error": repr(e)[:300]}
        print(m, "ERROR", repr(e)[:200], flush=True)
json.dump(out, open(sys.argv[1], "w"), indent=2)
