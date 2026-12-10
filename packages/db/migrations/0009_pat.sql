-- Up Migration
-- S11a (ruling 6 on #46). Additive. 04 is updated in the same PR.
-- One external_agent per (person, case-insensitive name): makes "reuse or create" race-free.
CREATE UNIQUE INDEX principal_external_agent_name_uq ON principal (workspace_id, acts_for_principal_id, lower(display_name)) WHERE kind = 'external_agent';
-- GET /tokens lists the actor's own tokens.
CREATE INDEX personal_access_token_user_idx ON personal_access_token (workspace_id, user_principal_id);

-- Down Migration
DROP INDEX IF EXISTS personal_access_token_user_idx;
DROP INDEX IF EXISTS principal_external_agent_name_uq;
