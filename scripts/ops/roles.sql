-- Restricted runtime roles (mirror of apps/api/src/db/roles.ts) for scratch-restore recovery. Run as the owner; passwords via psql -v.
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', 'peoplecore_app', :'app_pw') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='peoplecore_app') \gexec
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', 'peoplecore_analytics', :'an_pw') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='peoplecore_analytics') \gexec
GRANT USAGE ON SCHEMA public TO peoplecore_app, peoplecore_analytics;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO peoplecore_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO peoplecore_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM peoplecore_analytics;
GRANT SELECT ON employees, departments, attendance_records, holidays, leave_balances, leave_types TO peoplecore_analytics;
ALTER ROLE peoplecore_analytics SET default_transaction_read_only = on;
