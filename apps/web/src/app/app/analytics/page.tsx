"use client";
import { useQuery } from "@tanstack/react-query";
import { Card, PageTitle, QueryState, Table } from "@/components/ui";
import { useSession } from "@/lib/session";

function Bar({ label, value, max, suffix = "" }: { label: string; value: number; max: number; suffix?: string }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="w-28 shrink-0 truncate">{label}</span>
      <div className="h-3 flex-1 rounded bg-slate-100" role="img" aria-label={`${label}: ${value}${suffix}`}><div className="h-3 rounded bg-indigo-600" style={{ width: `${w}%` }} /></div>
      <span className="w-14 text-right tabular-nums">{value}{suffix}</span>
    </div>
  );
}

export default function AnalyticsPage() {
  const { api } = useSession();
  const hc = useQuery({ queryKey: ["an", "headcount"], queryFn: () => api("/analytics/headcount"), retry: 0 });
  const att = useQuery({ queryKey: ["an", "attendance"], queryFn: () => api("/analytics/attendance-trends"), retry: 0 });
  const lv = useQuery({ queryKey: ["an", "leave"], queryFn: () => api("/analytics/leave-utilization"), retry: 0 });
  const hire = useQuery({ queryKey: ["an", "hiring"], queryFn: () => api("/analytics/hiring-trends?months=12"), retry: 0 });
  const attr = useQuery({ queryKey: ["an", "attrition"], queryFn: () => api("/analytics/attrition?months=12"), retry: 0 });
  const maxHc = Math.max(1, ...(hc.data?.by_department ?? []).map((d: { count: number }) => d.count));
  const maxHire = Math.max(1, ...(hire.data?.months ?? []).map((m: { hires: number }) => m.hires));
  return (
    <>
      <PageTitle sub="Computed by the FastAPI analytics service from live (synthetic) data. Definitions are shown with each report.">Workforce analytics</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Headcount by department">
          <QueryState q={{ ...hc, data: undefined }}>
            <p className="mb-2 text-sm text-slate-600" data-testid="headcount-total">Total: {hc.data?.total}</p>
            <div className="flex flex-col gap-1">{(hc.data?.by_department ?? []).map((d: { department: string; count: number }) => <Bar key={d.department} label={d.department} value={d.count} max={maxHc} />)}</div>
            <p className="mt-2 text-xs text-slate-500">{hc.data?.definition}</p>
          </QueryState>
        </Card>
        <Card title="Hiring (last 12 months)">
          <QueryState q={{ ...hire, data: undefined }}>
            <div className="flex flex-col gap-1">{(hire.data?.months ?? []).map((m: { month: string; hires: number }) => <Bar key={m.month} label={m.month} value={m.hires} max={maxHire} />)}</div>
            <p className="mt-2 text-xs text-slate-500">Total hires: {hire.data?.total_hires}</p>
          </QueryState>
        </Card>
        <Card title="Leave utilization">
          <QueryState q={{ ...lv, data: undefined }}>
            <Table caption="Leave utilization" cols={[{ key: "leave_type", label: "Type" }, { key: "entitled_days", label: "Entitled" }, { key: "used_days", label: "Used" }, { key: "utilization_pct", label: "Utilization", render: (r) => `${r.utilization_pct}%` }]} rows={(lv.data?.by_type ?? []).map((r: object, i: number) => ({ id: i, ...r }))} />
            <p className="mt-2 text-xs text-slate-500">{lv.data?.definition}</p>
          </QueryState>
        </Card>
        <Card title="Attrition">
          <QueryState q={{ ...attr, data: undefined }}>
            <p className="mb-2 text-sm" data-testid="attrition-rate">12-month attrition: <strong>{attr.data?.period_attrition_rate_pct}%</strong> ({attr.data?.period_terminations} leavers)</p>
            <Table caption="Attrition by month" cols={[{ key: "month", label: "Month" }, { key: "terminations", label: "Leavers" }, { key: "headcount_start", label: "Start HC" }, { key: "headcount_end", label: "End HC" }, { key: "attrition_rate_pct", label: "Rate", render: (r) => `${r.attrition_rate_pct}%` }]} rows={(attr.data?.months ?? []).map((r: object, i: number) => ({ id: i, ...r }))} />
            <p className="mt-2 text-xs text-slate-500">{attr.data?.definition}</p>
          </QueryState>
        </Card>
        <div className="lg:col-span-2">
          <Card title="Attendance trend (last 30 days)">
            <QueryState q={{ ...att, data: undefined }}>
              <p className="mb-2 text-sm" data-testid="attendance-rate">Overall attendance rate: <strong>{att.data?.overall_attendance_rate_pct}%</strong></p>
              <div className="grid gap-1 md:grid-cols-2">{(att.data?.days ?? []).slice(-14).map((d: { date: string; attendance_rate_pct: string }) => <Bar key={d.date} label={d.date} value={Number(d.attendance_rate_pct)} max={100} suffix="%" />)}</div>
              <p className="mt-2 text-xs text-slate-500">{att.data?.definition}</p>
            </QueryState>
          </Card>
        </div>
      </div>
    </>
  );
}
