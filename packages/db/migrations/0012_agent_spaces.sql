-- Up Migration
-- D25 (#133). Additive. Agent-proposed Houses and rooms: the workspace setting, the proposal row, and the
-- tool for room masters that exist already (versions are rows, D24).
ALTER TABLE workspace ADD COLUMN agent_spaces text NOT NULL DEFAULT 'ask' CHECK (agent_spaces IN ('ask','allow'));

-- rooms: [{name, purpose, memberIds[], leadId|null, agentIds[]}], ids resolved by code, immutable.
CREATE TABLE space_proposal (id uuid PRIMARY KEY DEFAULT uuidv7(), workspace_id uuid NOT NULL REFERENCES workspace,
  room_id uuid NOT NULL, proposed_by uuid NOT NULL, acting_for_principal_id uuid NOT NULL, proposed_in_run_id uuid REFERENCES run,
  house_id uuid, new_house_name text CHECK (char_length(new_house_name) BETWEEN 1 AND 100), rooms jsonb NOT NULL,
  state text NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','approved','declined')),
  fell_back boolean NOT NULL DEFAULT false, created_via text CHECK (created_via IN ('approval','allow')),
  decided_by uuid, decided_at timestamptz, created_house_id uuid, created_room_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, room_id) REFERENCES room (workspace_id, id),
  FOREIGN KEY (workspace_id, proposed_by) REFERENCES principal (workspace_id, id),
  FOREIGN KEY (workspace_id, acting_for_principal_id) REFERENCES principal (workspace_id, id),
  FOREIGN KEY (workspace_id, house_id) REFERENCES house (workspace_id, id),
  CHECK ((house_id IS NULL) <> (new_house_name IS NULL)),
  CHECK ((state = 'proposed') = (decided_by IS NULL)),
  CHECK ((state = 'approved') = (created_via IS NOT NULL)));
CREATE INDEX space_proposal_room_idx ON space_proposal (room_id, created_at);
ALTER TABLE house ADD COLUMN space_proposal_id uuid REFERENCES space_proposal;
ALTER TABLE room ADD COLUMN space_proposal_id uuid REFERENCES space_proposal,
  ADD COLUMN purpose text CHECK (char_length(purpose) BETWEEN 1 AND 200);

-- Room masters never narrowed get one new version with propose_space. Narrowed and retired masters are untouched.
INSERT INTO agent_definition (workspace_id, principal_id, version, kind, team, accepts, model_route, tool_grant, system_prompt,
    direction, status, template_key, scope, room_id, house_id, task_id, created_by)
  SELECT d.workspace_id, d.principal_id, d.version + 1, d.kind, d.team, d.accepts, d.model_route,
    d.tool_grant || ARRAY['propose_space'], d.system_prompt, d.direction, d.status, d.template_key, d.scope, d.room_id,
    d.house_id, d.task_id, d.created_by
  FROM (SELECT DISTINCT ON (principal_id) * FROM agent_definition WHERE template_key = 'room-master' ORDER BY principal_id, version DESC) d
  WHERE d.status <> 'retired'
    AND d.tool_grant @> ARRAY['get','reply','report','checkpoint','save_draft','propose_decision','delegate','ask','propose_send','direct_task']
    AND NOT ('propose_space' = ANY (d.tool_grant));

-- Down Migration
UPDATE agent_definition SET tool_grant = array_remove(tool_grant, 'propose_space') WHERE 'propose_space' = ANY (tool_grant);
ALTER TABLE room DROP COLUMN purpose, DROP COLUMN space_proposal_id;
ALTER TABLE house DROP COLUMN space_proposal_id;
DROP TABLE IF EXISTS space_proposal;
ALTER TABLE workspace DROP COLUMN agent_spaces;
