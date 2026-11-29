"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Badge, Card, PageTitle, QueryState } from "@/components/ui";
import { can, useSession } from "@/lib/session";

export default function Dashboard() {
  const { me, api } = useSession();
  const role = me!.role;
  const profile = useQuery({ queryKey: ["me-employee"], queryFn: () => api("/employees/me"), enabled: !!me?.employeeId });
  const balances = useQuery({ queryKey: ["balances"], queryFn: () => api("/leave/balances"), enabled: !!me?.employeeId });
  const approvals = useQuery({ queryKey: ["approvals-count"], queryFn: () => api("/leave/requests?scope=approvals&pageSize=1"), enabled: can.approver(role) });
  const summary = useQuery({ queryKey: ["analytics", "summary"], queryFn: () => api("/analytics/summary"), enabled: can.hr(role), retry: 0 });
  const payroll = useQuery({ queryKey: ["payroll-summary"], queryFn: () => api("/payroll/summary"), enabled: can.payroll(role) });

  return (
    <>
      <PageTitle sub="Your workspace, tailored to your role.">Welcome{me?.fullName ? `, ${me.fullName.split(" ")[0]}` : ""}</PageTitle>
      <div className="grid gap-4 md:grid-cols-2">
        {me?.employeeId && (
          <Card title="My profile">
            <QueryState q={profile}>
              {profile.data && <dl className="grid grid-cols-2 gap-1 text-sm"><dt className="text-slate-500">Code</dt><dd>{profile.data.data.code}</dd><dt className="text-slate-500">Title</dt><dd>{profile.data.data.jobTitle}</dd><dt className="text-slate-500">Department</dt><dd>{profile.data.data.department ?? "—"}</dd><dt className="text-slate-500">Manager</dt><dd>{profile.data.data.managerName ?? "—"}</dd><dt className="text-slate-500">Status</dt><dd><Badge tone="green">{profile.data.data.status}</Badge></dd></dl>}
            </QueryState>
          </Card>
        )}
        {me?.employeeId && (
          <Card title="Leave balances" actions={<Link className="text-sm text-indigo-700 underline" href="/app/leave">Request leave</Link>}>
            <QueryState q={balances}>
              <ul className="text-sm">{balances.data?.data.map((b: { code: string; name: string; remaining: string }) => <li key={b.code} className="flex justify-between border-b py-1 last:border-0"><span>{b.name}</span><span className="font-medium">{b.remaining} days left</span></li>)}</ul>
            </QueryState>
          </Card>
        )}
        {can.approver(role) && (
          <Card title="Pending approvals" actions={<Link className="text-sm text-indigo-700 underline" href="/app/approvals">Review</Link>}>
            <QueryState q={{ ...approvals, data: undefined }}><p className="text-2xl font-semibold" data-testid="approvals-count">{approvals.data?.meta.total ?? 0}</p><p className="text-sm text-slate-600">leave requests awaiting you</p></QueryState>
          </Card>
        )}
        {can.hr(role) && (
          <Card title="Workforce snapshot" actions={<Link className="text-sm text-indigo-700 underline" href="/app/analytics">Details</Link>}>
            <QueryState q={{ ...summary, data: undefined }}>
              {summary.data && <dl className="grid grid-cols-2 gap-1 text-sm"><dt>Headcount</dt><dd>{summary.data.headcount}</dd><dt>Attendance (30d)</dt><dd>{summary.data.attendanceRate30dPct ?? summary.data.attendance_rate_30d_pct}%</dd><dt>Leave utilization</dt><dd>{summary.data.leave_utilization_pct}%</dd><dt>Attrition (12m)</dt><dd>{summary.data.attrition_12m_pct}%</dd></dl>}
            </QueryState>
          </Card>
        )}
        {can.payroll(role) && (
          <Card title="Payroll runs" actions={<Link className="text-sm text-indigo-700 underline" href="/app/payroll">Open payroll</Link>}>
            <QueryState q={payroll} empty="No payroll runs yet.">
              <ul className="text-sm">{payroll.data?.data.slice(0, 3).map((r: { year: number; month: number; status: string; totalNet: string }) => <li key={`${r.year}-${r.month}`} className="flex justify-between border-b py-1 last:border-0"><span>{r.year}-{String(r.month).padStart(2, "0")}</span><Badge tone={r.status === "completed" ? "green" : "amber"}>{r.status}</Badge></li>)}</ul>
            </QueryState>
          </Card>
        )}
      </div>
    </>
  );
}
