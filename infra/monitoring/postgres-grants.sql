-- run in each monitored database after creating the oghma_monitor login
SELECT current_database() AS database_name \gset
GRANT CONNECT ON DATABASE :"database_name" TO oghma_monitor;
GRANT USAGE ON SCHEMA app TO oghma_monitor;
GRANT SELECT (type, status, created_at, updated_at, claim_expires_at)
  ON app.canvas_import_jobs TO oghma_monitor;
GRANT SELECT (status, updated_at, claim_expires_at)
  ON app.canvas_imports TO oghma_monitor;
GRANT SELECT (state, updated_at, lease_until)
  ON app.study_jobs TO oghma_monitor;
GRANT SELECT (status, created_at, updated_at, completed_at, lease_expires_at)
  ON app.chat_generations TO oghma_monitor;
GRANT SELECT (status, updated_at, result_url_expires_at)
  ON app.marker_jobs TO oghma_monitor;
