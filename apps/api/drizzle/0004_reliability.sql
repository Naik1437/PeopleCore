ALTER TABLE "job_failures" ADD COLUMN "retry_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_failures" ADD COLUMN "retry_enqueued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox" ADD COLUMN "claim_token" uuid;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "inputs_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "payroll_runs" ADD COLUMN "input_version" integer DEFAULT 1 NOT NULL;