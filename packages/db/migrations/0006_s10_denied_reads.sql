-- Up Migration
-- S10a (ruling 11 on #45). Additive. 04 is updated in the same PR.
-- denied_read_count: reads by the run's `get` that were `not_found`; "Why?" shows only the count (10 §3, INV-04).
ALTER TABLE run ADD COLUMN denied_read_count int NOT NULL DEFAULT 0;

-- Down Migration
ALTER TABLE run DROP COLUMN IF EXISTS denied_read_count;
