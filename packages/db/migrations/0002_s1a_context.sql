-- Up Migration
-- S1a (orchestrator rulings 4 and 9 on #7). Additive only; 04 is updated in the same PR.
-- manifest.context: the rendered context.md, so the bridge (in web) can serve get(ref: "context") exactly.
ALTER TABLE manifest ADD COLUMN context text NOT NULL DEFAULT '';
-- message.about_room_id: the room a Home message is about ("about room..." picker); read gated by room.read at compile (INV-06).
ALTER TABLE message ADD COLUMN about_room_id uuid;
ALTER TABLE message ADD FOREIGN KEY (workspace_id, about_room_id) REFERENCES room (workspace_id, id);

-- Down Migration
ALTER TABLE message DROP COLUMN IF EXISTS about_room_id;
ALTER TABLE manifest DROP COLUMN IF EXISTS context;
