-- Up Migration
-- S15 (D24, #91). Additive, then backfilled. 04 is updated in the same PR (and was by the D24 spec).
-- template_key: the base template. scope: where the agent belongs. created_by: the person who made it (NULL for template-bootstrapped agents).
ALTER TABLE agent_definition ADD COLUMN template_key text, ADD COLUMN scope text CHECK (scope IN ('room','house','task')),
  ADD COLUMN room_id uuid, ADD COLUMN house_id uuid, ADD COLUMN task_id uuid REFERENCES task, ADD COLUMN created_by uuid,
  ADD FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id), ADD FOREIGN KEY (workspace_id, house_id) REFERENCES house (workspace_id, id),
  ADD FOREIGN KEY (workspace_id, created_by) REFERENCES principal (workspace_id, id);

-- Backfill 1: template_key from the latest version's kind and team (every version of a principal gets the same key).
UPDATE agent_definition d
   SET template_key = CASE l.kind WHEN 'room_master' THEN 'room-master' WHEN 'personal' THEN 'personal'
                                  ELSE CASE WHEN l.team = 'qa' THEN 'reviewer' ELSE 'worker' END END
  FROM (SELECT DISTINCT ON (principal_id) principal_id, kind, team FROM agent_definition ORDER BY principal_id, version DESC) l
 WHERE l.principal_id = d.principal_id;

-- Backfill 2: scope. A personal agent belongs to its owner's Home; a room master to the one room naming it; a specialist to the one House of its rooms.
UPDATE agent_definition d SET scope = 'room', room_id = r.id
  FROM principal p JOIN room r ON r.kind = 'home' AND r.workspace_id = p.workspace_id AND r.owner_principal_id = p.acts_for_principal_id
 WHERE d.template_key = 'personal' AND p.id = d.principal_id;
UPDATE agent_definition d SET scope = 'room', room_id = r.id
  FROM room r
 WHERE d.template_key = 'room-master' AND r.master_agent_id = d.principal_id AND r.workspace_id = d.workspace_id
   AND (SELECT count(*) FROM room r2 WHERE r2.master_agent_id = d.principal_id) = 1;
UPDATE agent_definition d SET scope = 'house', house_id = h.house_id
  FROM (SELECT m.principal_id, (array_agg(r.house_id))[1] AS house_id
          FROM room_member m JOIN room r ON r.id = m.room_id
         WHERE r.house_id IS NOT NULL GROUP BY m.principal_id HAVING count(DISTINCT r.house_id) = 1) h
 WHERE d.template_key IN ('worker','reviewer') AND h.principal_id = d.principal_id;

-- Backfill 3: a row whose place cannot be derived is retired; it loses its room_member rows and its queued reply requests (05 Agent definition retire).
CREATE TEMP TABLE s15_unplaced ON COMMIT DROP AS SELECT DISTINCT principal_id FROM agent_definition WHERE scope IS NULL;
UPDATE run SET state = 'failed', error = 'superseded', ended_at = now(), token_revoked_at = now()
 WHERE state = 'queued' AND reply_request_id IN
   (SELECT id FROM reply_request WHERE state = 'queued' AND agent_principal_id IN (SELECT principal_id FROM s15_unplaced));
UPDATE reply_request SET state = 'cancelled' WHERE state = 'queued' AND agent_principal_id IN (SELECT principal_id FROM s15_unplaced);
DELETE FROM room_member WHERE principal_id IN (SELECT principal_id FROM s15_unplaced);
UPDATE agent_definition SET status = 'retired', scope = CASE WHEN template_key IN ('worker','reviewer') THEN 'house' ELSE 'room' END
 WHERE principal_id IN (SELECT principal_id FROM s15_unplaced);

ALTER TABLE agent_definition ALTER COLUMN template_key SET NOT NULL, ALTER COLUMN scope SET NOT NULL,
  ADD CONSTRAINT agent_definition_scope_ck CHECK (status = 'retired' OR ((scope = 'room') = (room_id IS NOT NULL)
    AND (scope = 'house') = (house_id IS NOT NULL) AND (scope = 'task') = (task_id IS NOT NULL)));
CREATE INDEX agent_definition_task_idx ON agent_definition (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX agent_definition_room_idx ON agent_definition (room_id) WHERE room_id IS NOT NULL;
CREATE INDEX agent_definition_house_idx ON agent_definition (house_id) WHERE house_id IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS agent_definition_house_idx;
DROP INDEX IF EXISTS agent_definition_room_idx;
DROP INDEX IF EXISTS agent_definition_task_idx;
ALTER TABLE agent_definition DROP CONSTRAINT IF EXISTS agent_definition_scope_ck,
  DROP COLUMN created_by, DROP COLUMN task_id, DROP COLUMN house_id, DROP COLUMN room_id, DROP COLUMN scope, DROP COLUMN template_key;
