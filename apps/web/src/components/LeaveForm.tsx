"use client";
import { z } from "zod";
import { Btn, Field, Notice, inputCls, useZodForm } from "@/components/ui";

export const leaveSchema = z.object({
  leaveTypeId: z.string().min(1, "Choose a leave type"),
  startDate: z.string().min(1, "Start date is required"),
  endDate: z.string().min(1, "End date is required"),
  reason: z.string().max(500).optional(),
}).refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { path: ["endDate"], message: "End date must be on or after start date" });

export function LeaveForm({ types, onSubmit, pending, error }: { types: { id: string; name: string }[]; onSubmit: (v: z.infer<typeof leaveSchema>) => void; pending: boolean; error?: string }) {
  const form = useZodForm(leaveSchema);
  return (
    <form noValidate className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); const v = form.parse(e.currentTarget); if (v) onSubmit(v); }}>
      <Field label="Leave type" name="leaveTypeId" error={form.errors.leaveTypeId}>
        <select id="leaveTypeId" name="leaveTypeId" className={inputCls} defaultValue=""><option value="">Select…</option>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start date" name="startDate" error={form.errors.startDate}><input id="startDate" name="startDate" type="date" className={inputCls} /></Field>
        <Field label="End date" name="endDate" error={form.errors.endDate}><input id="endDate" name="endDate" type="date" className={inputCls} /></Field>
      </div>
      <Field label="Reason (optional)" name="reason"><input id="reason" name="reason" className={inputCls} /></Field>
      {error && <Notice kind="error">{error}</Notice>}
      <Btn type="submit" disabled={pending}>{pending ? "Submitting…" : "Request leave"}</Btn>
    </form>
  );
}

