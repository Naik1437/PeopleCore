-- Custom constraints Drizzle cannot express declaratively.
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
-- Overlapping leave prevention enforced by the database (race-proof), for any live request.
ALTER TABLE leave_requests ADD CONSTRAINT leave_no_overlap
  EXCLUDE USING gist (employee_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
  WHERE (status IN ('pending_manager', 'pending_hr', 'approved'));--> statement-breakpoint
-- At most one open check-in per employee.
CREATE UNIQUE INDEX attendance_one_open ON attendance_records (employee_id) WHERE check_out IS NULL;--> statement-breakpoint
-- At most one pending correction per employee/date.
CREATE UNIQUE INDEX correction_one_pending ON attendance_corrections (employee_id, work_date) WHERE status = 'pending';--> statement-breakpoint
-- Query-pattern indexes (approvals queue, audit browsing, payslip lookup).
CREATE INDEX leave_status_idx ON leave_requests (status, created_at DESC);--> statement-breakpoint
CREATE INDEX audit_created_idx ON audit_logs (created_at DESC);--> statement-breakpoint
CREATE INDEX audit_resource_idx ON audit_logs (resource, resource_id);--> statement-breakpoint
CREATE INDEX payslips_employee_idx ON payslips (employee_id, created_at DESC);--> statement-breakpoint
CREATE INDEX job_failures_open_idx ON job_failures (created_at DESC) WHERE resolved_at IS NULL;
