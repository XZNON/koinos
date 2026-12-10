-- Up Migration
-- S4b (rulings 10 and 11 on #23). Additive. 04 is updated in the same PR.
-- decline_reason: why a completed run left its request `declined` (shown on the chip).
-- resume_at: a request stopped by a daily ceiling goes back to `queued` and starts again at this time (DN-12).
ALTER TABLE reply_request ADD COLUMN decline_reason text, ADD COLUMN resume_at timestamptz;

-- Down Migration
ALTER TABLE reply_request DROP COLUMN IF EXISTS resume_at, DROP COLUMN IF EXISTS decline_reason;
