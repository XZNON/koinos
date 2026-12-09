"""Probe SubQ Savant (chat) and Snap (decision) for capabilities Koinos agent turns need.
Usage: python probe.py <keyfile> <outdir>
"""
import sys, json, time, os
import requests

KEY = open(sys.argv[1]).read().strip()
OUT = sys.argv[2]
BASE = "https://api.subq.ai/v1"
H = {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"}
MODEL = os.environ.get("CHAT_MODEL", "subq-savant-1.4")
results = {}

TOOLS = [
    {"type": "function", "function": {
        "name": "get_record",
        "description": "Fetch an authorized Koinos record (decision, task, artifact) by reference.",
        "parameters": {"type": "object", "properties": {
            "ref": {"type": "string", "description": "Record reference, e.g. decision:checkout-api"}},
            "required": ["ref"]}}},
    {"type": "function", "function": {
        "name": "reply",
        "description": "Post a reply in the room. The only way to speak to people.",
        "parameters": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}}},
    {"type": "function", "function": {
        "name": "delegate",
        "description": "Delegate a task to another agent.",
        "parameters": {"type": "object", "properties": {
            "assignee": {"type": "string"}, "brief": {"type": "string"},
            "criteria": {"type": "array", "items": {"type": "string"}}},
            "required": ["assignee", "brief", "criteria"]}}},
]
SYS = ("You are the room master agent in a Koinos room. You can only act through tools. "
       "Always call get_record before answering questions about decisions. Use reply to answer.")


def call(name, body, path="/chat/completions", stream=False, timeout=120):
    t = time.perf_counter()
    try:
        r = requests.post(f"{BASE}{path}", headers=H, json=body, timeout=timeout, stream=stream)
    except Exception as ex:
        results[name] = {"error": type(ex).__name__, "detail": str(ex)[:300]}
        return None, None
    if stream:
        chunks = []
        first = None
        for line in r.iter_lines():
            if not line:
                continue
            if first is None:
                first = time.perf_counter() - t
            chunks.append(line.decode("utf-8", "replace"))
        dt = time.perf_counter() - t
        results[name] = {"status": r.status_code, "latency_s": round(dt, 2), "ttfb_s": round(first or 0, 2),
                         "n_chunks": len(chunks), "first_chunks": chunks[:4], "last_chunks": chunks[-4:]}
        return r, chunks
    dt = time.perf_counter() - t
    try:
        j = r.json()
    except Exception:
        j = {"raw": r.text[:500]}
    results[name] = {"status": r.status_code, "latency_s": round(dt, 2), "body": j}
    return r, j


# 1 basic chat
call("01_basic", {"model": MODEL, "messages": [
    {"role": "system", "content": "Answer in one short sentence."},
    {"role": "user", "content": "What is 17 * 3?"}]})

# 2 tool call, auto
msgs = [{"role": "system", "content": SYS},
        {"role": "user", "content": "Asha: what is the currently approved Checkout API decision?"}]
_, j = call("02_tool_auto", {"model": MODEL, "messages": msgs, "tools": TOOLS, "tool_choice": "auto"})

# 3 multi-turn: return tool result, expect reply tool call
try:
    m = j["choices"][0]["message"]
    tc = m["tool_calls"][0]
    msgs2 = msgs + [m, {"role": "tool", "tool_call_id": tc["id"],
                        "content": json.dumps({"ref": "decision:checkout-api", "status": "approved", "revision": 2,
                                               "value": "Guest checkout requires email only; phone optional.",
                                               "supersedes": 1})}]
    call("03_tool_result_roundtrip", {"model": MODEL, "messages": msgs2, "tools": TOOLS, "tool_choice": "auto"})
except Exception as ex:
    results["03_tool_result_roundtrip"] = {"skipped": f"no tool call in 02: {type(ex).__name__}"}

# 4 parallel tool calls
call("04_parallel", {"model": MODEL, "messages": [
    {"role": "system", "content": SYS},
    {"role": "user", "content": "Fetch both decision:checkout-api and decision:auth-flow, in parallel, in one step."}],
    "tools": TOOLS, "tool_choice": "auto", "parallel_tool_calls": True})

# 5 tool_choice required / named
call("05_required", {"model": MODEL, "messages": msgs, "tools": TOOLS, "tool_choice": "required"})
call("06_named", {"model": MODEL, "messages": [
    {"role": "system", "content": SYS},
    {"role": "user", "content": "Ben: please get QA to verify the guest form against the build."}],
    "tools": TOOLS, "tool_choice": {"type": "function", "function": {"name": "delegate"}}})

# 7 streaming with tools
call("07_stream_tools", {"model": MODEL, "messages": msgs, "tools": TOOLS, "tool_choice": "auto", "stream": True,
                         "stream_options": {"include_usage": True}}, stream=True)

# 8 streaming plain text
call("08_stream_text", {"model": MODEL, "messages": [{"role": "user", "content": "Write two sentences about rooms."}],
                        "stream": True}, stream=True)

# 9 structured output json_schema
call("09_json_schema", {"model": MODEL, "messages": [
    {"role": "user", "content": "Propose a decision: key checkout.guest_fields, with value and rationale."}],
    "response_format": {"type": "json_schema", "json_schema": {"name": "proposal", "strict": True, "schema": {
        "type": "object", "additionalProperties": False,
        "properties": {"key": {"type": "string"}, "value": {"type": "string"}, "rationale": {"type": "string"}},
        "required": ["key", "value", "rationale"]}}}})

# 10 reasoning effort accepted?
call("10_reasoning_effort", {"model": MODEL, "reasoning_effort": "low", "messages": [
    {"role": "user", "content": "Say ok."}]})

# 11 max_tokens / temperature accepted
call("11_params", {"model": MODEL, "max_tokens": 50, "temperature": 0.2, "messages": [
    {"role": "user", "content": "Say ok."}]})

# 12 Snap decision via /v1/systemone
call("12_snap_systemone", {"model": "subq-snap-1.2",
    "state": "Approved decision (rev 2): Guest checkout requires email only; phone optional.\n"
             "New draft text: 'The guest form will require a phone number.'",
    "questions": [{"id": "conflict", "instructions": "Does the draft conflict with the approved decision?",
                   "type": "choice", "options": ["conflicts", "consistent"]}]}, path="/systemone")

json.dump(results, open(os.path.join(OUT, f"probe_{MODEL}.json"), "w"), indent=1)
for k, v in results.items():
    s = json.dumps(v)
    print(k, s[:700])
    print()
