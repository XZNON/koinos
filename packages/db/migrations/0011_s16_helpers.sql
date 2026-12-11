-- Up Migration
-- S16 (D24, #92). Additive. The reply request whose run delegated this task; the helper limit counts per parent task or per reply request (INV-08).
ALTER TABLE task ADD COLUMN delegated_from_reply_request_id uuid REFERENCES reply_request;
CREATE INDEX task_delegated_from_reply_request_idx ON task (delegated_from_reply_request_id) WHERE delegated_from_reply_request_id IS NOT NULL;
CREATE INDEX task_parent_idx ON task (parent_task_id) WHERE parent_task_id IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS task_parent_idx;
DROP INDEX IF EXISTS task_delegated_from_reply_request_idx;
ALTER TABLE task DROP COLUMN delegated_from_reply_request_id;
