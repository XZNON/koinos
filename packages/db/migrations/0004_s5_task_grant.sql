-- Up Migration
-- S5a (orchestrator ruling 3 on #24). Additive only; 04 is updated in the same PR.
-- task.tool_grant: the child grant of INV-07. NULL means "the assignee definition's grant".
ALTER TABLE task ADD COLUMN tool_grant text[];

-- Down Migration
ALTER TABLE task DROP COLUMN IF EXISTS tool_grant;
