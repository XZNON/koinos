-- Up Migration
-- S4a (orchestrator rulings 3 and 4 on #23). 04 is updated in the same PR.
-- spend_day: a settled call can cost more than its estimate, so the ceiling is enforced only by the conditional
-- reserve UPDATE (reserved + spent + estimate <= ceiling). A spec-bug exception to the additive-only rule.
ALTER TABLE spend_day DROP CONSTRAINT spend_day_check;
ALTER TABLE spend_day ADD CONSTRAINT spend_day_nonneg CHECK (reserved_microusd >= 0 AND spent_microusd >= 0);
-- run.reserved_microusd: spend reserved by in-flight calls of the run, checked with spent against budget_microusd.
ALTER TABLE run ADD COLUMN reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0);

-- Down Migration
ALTER TABLE run DROP COLUMN IF EXISTS reserved_microusd;
ALTER TABLE spend_day DROP CONSTRAINT IF EXISTS spend_day_nonneg;
ALTER TABLE spend_day ADD CONSTRAINT spend_day_check CHECK (reserved_microusd >= 0 AND spent_microusd >= 0 AND reserved_microusd + spent_microusd <= ceiling_microusd);
