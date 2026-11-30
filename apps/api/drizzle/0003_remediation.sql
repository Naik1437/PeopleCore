ALTER TABLE "outbox" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "claim_token" uuid;--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS employee_code_seq;--> statement-breakpoint
SELECT setval('employee_code_seq', GREATEST((SELECT COALESCE(MAX(substring(code from 2)::int), 0) FROM employees WHERE code ~ '^E[0-9]+$'), 1));
