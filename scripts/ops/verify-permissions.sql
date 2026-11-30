-- Proves effective permissions of the restored database for the application roles (fails the job via ON_ERROR_STOP on any surprise).
SET ROLE peoplecore_app;
SELECT 'app can read employees: ' || count(*) FROM employees;
SELECT 'app can read salaries: ' || count(*) FROM employee_salaries;
DO $$ BEGIN
  BEGIN EXECUTE 'CREATE TABLE should_fail(x int)'; RAISE EXCEPTION 'app role could CREATE TABLE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN EXECUTE 'CREATE ROLE evil'; RAISE EXCEPTION 'app role could CREATE ROLE'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN EXECUTE 'DROP TABLE audit_logs'; RAISE EXCEPTION 'app role could DROP'; EXCEPTION WHEN insufficient_privilege OR undefined_table THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE peoplecore_analytics;
SELECT 'analytics can read attendance: ' || count(*) FROM attendance_records;
DO $$ BEGIN
  BEGIN EXECUTE 'SELECT * FROM employee_salaries'; RAISE EXCEPTION 'analytics read salaries'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN EXECUTE 'SELECT * FROM users'; RAISE EXCEPTION 'analytics read users'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN EXECUTE 'SELECT * FROM documents'; RAISE EXCEPTION 'analytics read documents'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN EXECUTE 'UPDATE employees SET job_title = job_title'; RAISE EXCEPTION 'analytics wrote'; EXCEPTION WHEN insufficient_privilege OR read_only_sql_transaction THEN NULL; END;
END $$;
RESET ROLE;
SELECT 'PERMISSIONS OK';
