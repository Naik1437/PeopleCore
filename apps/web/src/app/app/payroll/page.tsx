"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Badge, Btn, Card, Field, Notice, PageTitle, QueryState, Table, inputCls, statusTone, useZodForm } from "@/components/ui";
import { friendlyError, inr } from "@/lib/api";
import { useSession } from "@/lib/session";

const runSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month") });
const salarySchema = z.object({ employeeId: z.string().min(1, "Choose an employee"), baseMonthly: z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, "Enter an amount like 52000.00") });

export default function PayrollPage() {
  const { api } = useSession();
  const qc = useQueryClient();
  const [sel, setSel] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const runForm = useZodForm(runSchema);
  const salForm = useZodForm(salarySchema);
  const runs = useQuery({ queryKey: ["runs"], queryFn: () => api("/payroll/runs?pageSize=12") });
  const detail = useQuery({ queryKey: ["run", sel], queryFn: () => api(`/payroll/runs/${sel}`), enabled: !!sel });
  const emps = useQuery({ queryKey: ["people-all"], queryFn: () => api("/employees?pageSize=100&status=active") });
  const run = useMutation({
    mutationFn: (v: z.infer<typeof runSchema>) => { const [year, month] = v.month.split("-").map(Number); return api("/payroll/runs", { method: "POST", body: { year, month } }); },
    onSuccess: (r) => { setMsg({ kind: "ok", text: r.meta.replayed ? "This period was already processed — showing the existing run (no duplicate created)." : "Payroll processed." }); setSel(r.data.id); qc.invalidateQueries({ queryKey: ["runs"] }); },
    onError: (e) => runForm.setFormError(friendlyError(e)),
  });
  const setSalary = useMutation({ mutationFn: (v: z.infer<typeof salarySchema>) => api(`/employees/${v.employeeId}/salary`, { method: "PUT", body: { baseMonthly: v.baseMonthly } }), onSuccess: () => setMsg({ kind: "ok", text: "Salary updated." }), onError: (e) => salForm.setFormError(friendlyError(e)) });
  async function exportFile(id: string) {
    try {
      const res = await api<Response>(`/payroll/runs/${id}/export`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a"); a.href = url; a.download = `mock-bank-${id.slice(0, 8)}.csv`; a.click(); URL.revokeObjectURL(url);
    } catch { setMsg({ kind: "error", text: "The mock bank file is not ready yet (the worker generates it shortly after the run)." }); }
  }
  return (
    <>
      <PageTitle sub="Calculated by the Decimal-based Python engine. Exports are MOCK files — no real payments are made.">Payroll</PageTitle>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Run payroll for a month">
          <form noValidate className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); const v = runForm.parse(e.currentTarget); if (v) run.mutate(v); }}>
            <Field label="Pay period" name="month" error={runForm.errors.month} hint="Re-running a processed month never creates duplicates."><input id="month" name="month" type="month" className={inputCls} /></Field>
            {runForm.formError && <Notice kind="error">{runForm.formError}</Notice>}
            <Btn type="submit" disabled={run.isPending}>{run.isPending ? "Processing…" : "Run payroll"}</Btn>
          </form>
        </Card>
        <Card title="Set base salary">
          <form noValidate className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); const v = salForm.parse(e.currentTarget); if (v) setSalary.mutate(v); }}>
            <Field label="Employee" name="employeeId" error={salForm.errors.employeeId}><select id="employeeId" name="employeeId" className={inputCls} defaultValue=""><option value="">Select…</option>{(emps.data?.data ?? []).map((p: { id: string; fullName: string; code: string }) => <option key={p.id} value={p.id}>{p.code} · {p.fullName}</option>)}</select></Field>
            <Field label="Monthly base (INR)" name="baseMonthly" error={salForm.errors.baseMonthly} />
            {salForm.formError && <Notice kind="error">{salForm.formError}</Notice>}
            <Btn type="submit" disabled={setSalary.isPending}>Save salary</Btn>
          </form>
        </Card>
      </div>
      <div className="mt-4 grid gap-4">
        <Card title="Payroll runs">
          <QueryState q={runs} empty="No payroll runs yet.">
            <Table caption="Payroll runs" cols={[{ key: "period", label: "Period", render: (r) => `${r.year}-${String(r.month).padStart(2, "0")}` }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { key: "employeeCount", label: "Employees" }, { key: "totalGross", label: "Gross", render: (r) => inr(r.totalGross) }, { key: "totalNet", label: "Net", render: (r) => inr(r.totalNet) }, { key: "id", label: "", render: (r) => <span className="flex gap-1"><Btn variant="ghost" onClick={() => setSel(r.id)}>Details</Btn>{r.status === "completed" && <Btn variant="ghost" onClick={() => exportFile(r.id)}>Export (mock)</Btn>}</span> }]} rows={runs.data?.data ?? []} />
          </QueryState>
        </Card>
        {sel && (
          <Card title="Run detail">
            <QueryState q={{ ...detail, data: undefined }}>
              {detail.data && (
                <>
                  <p className="mb-2 text-sm" data-testid="run-summary">{detail.data.data.year}-{String(detail.data.data.month).padStart(2, "0")} · {detail.data.data.employeeCount} employees · gross {inr(detail.data.data.totalGross)} · deductions {inr(detail.data.data.totalDeductions)} · net {inr(detail.data.data.totalNet)}</p>
                  <Table caption="Payslips in run" cols={[{ key: "code", label: "Code" }, { key: "fullName", label: "Employee" }, { key: "gross", label: "Gross", render: (r) => inr(r.gross) }, { key: "totalDeductions", label: "Deductions", render: (r) => inr(r.totalDeductions) }, { key: "net", label: "Net", render: (r) => inr(r.net) }, { key: "paymentStatus", label: "Payment (mock)" }]} rows={detail.data.data.payslips} />
                </>
              )}
            </QueryState>
          </Card>
        )}
      </div>
    </>
  );
}
