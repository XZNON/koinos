-- Up Migration
-- S10b (ruling 1 on #45). Additive. An ask task points at the task or reply request that asked it;
-- never `parent_task_id` (that would list the answering room's task among the asker's children).
ALTER TABLE task ADD COLUMN asked_from_task_id uuid REFERENCES task;
ALTER TABLE task ADD COLUMN asked_from_reply_request_id uuid REFERENCES reply_request;
ALTER TABLE task ADD CONSTRAINT task_ask_link_ck
  CHECK ((kind = 'ask') = (num_nonnulls(asked_from_task_id, asked_from_reply_request_id) = 1));
CREATE INDEX task_asked_from_task_idx ON task (asked_from_task_id) WHERE asked_from_task_id IS NOT NULL;
CREATE INDEX task_asked_from_request_idx ON task (asked_from_reply_request_id) WHERE asked_from_reply_request_id IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS task_asked_from_request_idx;
DROP INDEX IF EXISTS task_asked_from_task_idx;
ALTER TABLE task DROP CONSTRAINT IF EXISTS task_ask_link_ck;
ALTER TABLE task DROP COLUMN IF EXISTS asked_from_reply_request_id;
ALTER TABLE task DROP COLUMN IF EXISTS asked_from_task_id;
