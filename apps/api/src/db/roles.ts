import "../env.js";
import pg from "pg";

// Provisions least-privilege runtime roles (run by the one-shot `migrate` service with the OWNER credentials; idempotent).
//   peoplecore_app       : DML on application tables only (no DDL, no superuser/createrole/createdb)
//   peoplecore_analytics : SELECT on non-sensitive workforce tables only (no salary/payroll/documents/users)
const owner = process.env.DATABASE_URL!;
const appPw = process.env.APP_DB_PASSWORD;
const anPw = process.env.ANALYTICS_DB_PASSWORD;
if (!appPw || !anPw || appPw.length < 16 || anPw.length < 16) throw new Error("APP_DB_PASSWORD and ANALYTICS_DB_PASSWORD (>=16 chars) are required");
const lit = (s: string) => "'" + s.replace(/'/g, "''") + "'";

const client = new pg.Client({ connectionString: owner });
await client.connect();
const dbName = (await client.query("select current_database() as d")).rows[0].d as string;
const qi = (s: string) => '"' + s.replace(/"/g, '""') + '"';
const run = (sql: string) => client.query(sql);

for (const [role, pw] of [["peoplecore_app", appPw], ["peoplecore_analytics", anPw]] as const) {
  const exists = (await client.query("select 1 from pg_roles where rolname = $1", [role])).rowCount;
  await run(`${exists ? "ALTER" : "CREATE"} ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD ${lit(pw)}`);
  await run(`GRANT CONNECT ON DATABASE ${qi(dbName)} TO ${role}`);
  await run(`GRANT USAGE ON SCHEMA public TO ${role}`);
}
await run("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
await run("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO peoplecore_app");
await run("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO peoplecore_app");
await run("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO peoplecore_app");
await run("ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO peoplecore_app");
await run("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM peoplecore_analytics");
await run("GRANT SELECT ON employees, departments, attendance_records, holidays, leave_balances, leave_types TO peoplecore_analytics");
await run("ALTER ROLE peoplecore_analytics SET default_transaction_read_only = on");
console.log("runtime roles provisioned");
await client.end();
