"""Run against the dedicated, disposable Postgres Docker container named in argv.

Uses only the Python standard library and Docker CLI. Creates a fresh schema
for each run. Own the container before running this experiment.
"""

import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4


container = sys.argv[1]
schema = "koinos_probe_" + uuid4().hex[:12]


def run(sql, application_name="koinos_probe"):
    result = subprocess.run(
        [
            "docker", "exec", "-e", f"PGAPPNAME={application_name}", container,
            "psql", "-U", "postgres", "-XqAt", "-v", "ON_ERROR_STOP=1",
            "-c", f"SET search_path TO {schema}; {sql}",
        ],
        text=True,
        check=True,
        capture_output=True,
        timeout=20,
    )
    return result.stdout.strip().splitlines()


print("PostgreSQL", run("SHOW server_version")[0])
run(f"""
CREATE SCHEMA {schema};
CREATE TABLE action(id int PRIMARY KEY, status text, epoch int);
CREATE TABLE outbox(id int PRIMARY KEY);
INSERT INTO action VALUES (1, 'ready', 1);
CREATE TABLE event_sequence(id bigint GENERATED ALWAYS AS IDENTITY, label text);
CREATE TABLE cursor_head(room int PRIMARY KEY, cursor bigint);
INSERT INTO cursor_head VALUES (1, 0);
CREATE TABLE room_event(cursor bigint PRIMARY KEY, label text);
""")

claim = """
WITH claimed AS (
    UPDATE action SET status='dispatching'
    WHERE id=1 AND status='ready' AND epoch=1
    RETURNING id
) INSERT INTO outbox SELECT id FROM claimed RETURNING id;
"""
with ThreadPoolExecutor(max_workers=8) as pool:
    results = list(pool.map(lambda _: run(claim), range(8)))
assert sum(result == ["1"] for result in results) == 1, results
assert run("SELECT count(*) FROM outbox") == ["1"]
run("TRUNCATE outbox; UPDATE action SET status='ready', epoch=2")
assert run(claim) == []
assert run("SELECT count(*) FROM outbox") == ["0"]
print("Eight concurrent claims: one winner and one outbox record. Stale epoch: zero.")


def wait_until_sleeping(name):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        sleeping = run(
            "SELECT count(*) FROM pg_stat_activity WHERE application_name="
            f"'{name}' AND wait_event='PgSleep'"
        )
        if sleeping == ["1"]:
            return
        time.sleep(0.05)
    raise AssertionError("Could not observe the delayed transaction")


sequence_writer = schema + "_sequence"
with ThreadPoolExecutor(max_workers=1) as pool:
    delayed = pool.submit(
        run,
        "BEGIN; INSERT INTO event_sequence(label) VALUES ('earlier'); "
        "SELECT pg_sleep(4); COMMIT;",
        sequence_writer,
    )
    wait_until_sleeping(sequence_writer)
    run("INSERT INTO event_sequence(label) VALUES ('later')")
    seen = run("SELECT id FROM event_sequence ORDER BY id")
    assert seen == ["2"], seen
    delayed.result()
assert run("SELECT id FROM event_sequence WHERE id > 2") == []
assert run("SELECT id FROM event_sequence ORDER BY id") == ["1", "2"]
print("Identity cursor: consumer sees 2 first and misses 1 after the delayed commit.")

allocate = (
    "WITH next AS (UPDATE cursor_head SET cursor=cursor+1 WHERE room=1 "
    "RETURNING cursor) INSERT INTO room_event SELECT cursor, "
)
room_writer = schema + "_room"
with ThreadPoolExecutor(max_workers=1) as pool:
    delayed = pool.submit(
        run,
        "BEGIN; " + allocate + "'earlier' FROM next; SELECT pg_sleep(4); COMMIT;",
        room_writer,
    )
    wait_until_sleeping(room_writer)
    assert run("SELECT cursor FROM room_event") == []
    run(allocate + "'later' FROM next")
    delayed.result()
assert run("SELECT cursor || ':' || label FROM room_event ORDER BY cursor") == [
    "1:earlier", "2:later"
]
print("Locked room cursor: committed events observed in order 1, 2.")
