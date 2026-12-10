-- Up Migration
-- S12a (ruling 8 on #47). Additive. 04 is updated in the same PR.
-- room_id: the subject's room (the room cap and the reader check). dismissed_*: room-wide dismissal.
ALTER TABLE judgment ADD COLUMN room_id uuid REFERENCES room, ADD COLUMN dismissed_at timestamptz, ADD COLUMN dismissed_by uuid;
CREATE INDEX judgment_room_day_idx ON judgment (room_id, created_at);
CREATE INDEX judgment_subject_idx ON judgment (subject_kind, subject_id);

-- Down Migration
DROP INDEX IF EXISTS judgment_subject_idx;
DROP INDEX IF EXISTS judgment_room_day_idx;
ALTER TABLE judgment DROP COLUMN IF EXISTS dismissed_by, DROP COLUMN IF EXISTS dismissed_at, DROP COLUMN IF EXISTS room_id;
