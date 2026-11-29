import type { Request } from "express";
import type { Exec } from "../db/client.js";
import { sql } from "./sql.js";

export interface AuditEntry {
  action: string;
  resource: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
}
/** Append an audit row. Never put salary amounts or document contents in metadata. */
export async function audit(ex: Exec, req: Pick<Request, "id" | "auth"> | { id?: string; auth?: { userId: string } }, e: AuditEntry) {
  await ex.execute(
    sql`insert into audit_logs (actor_user_id, action, resource, resource_id, request_id, metadata)
        values (${req.auth?.userId ?? null}, ${e.action}, ${e.resource}, ${e.resourceId ?? null}, ${req.id ?? null}, ${JSON.stringify(e.metadata ?? {})}::jsonb)`,
  );
}
