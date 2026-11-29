"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Btn, Card, Notice, PageTitle, QueryState, Table, statusTone } from "@/components/ui";
import { friendlyError } from "@/lib/api";
import { can, useSession } from "@/lib/session";

export default function ApprovalsPage() {
  const { me, api } = useSession();
  const qc = useQueryClient();
  const [err, setErr] = useState("");
  const leave = useQuery({ queryKey: ["leave-approvals"], queryFn: () => api("/leave/requests?scope=approvals&pageSize=50") });
  const corr = useQuery({ queryKey: ["corr-approvals"], queryFn: () => api("/attendance/corrections?scope=approvals&pageSize=50") });
  const decideLeave = useMutation({ mutationFn: (v: { id: string; decision: "approve" | "reject" }) => api(`/leave/requests/${v.id}/decision`, { method: "POST", body: { decision: v.decision } }), onSuccess: () => { setErr(""); qc.invalidateQueries({ queryKey: ["leave-approvals"] }); qc.invalidateQueries({ queryKey: ["approvals-count"] }); }, onError: (e) => setErr(friendlyError(e)) });
  const decideCorr = useMutation({ mutationFn: (v: { id: string; decision: "approved" | "rejected" }) => api(`/attendance/corrections/${v.id}/decision`, { method: "POST", body: { decision: v.decision } }), onSuccess: () => { setErr(""); qc.invalidateQueries({ queryKey: ["corr-approvals"] }); }, onError: (e) => setErr(friendlyError(e)) });
  return (
    <>
      <PageTitle sub={can.hr(me!.role) ? "All pending items across the company." : "Requests from your direct reports."}>Approvals</PageTitle>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="grid gap-4">
        <Card title="Leave requests">
          <QueryState q={leave} empty="No leave requests are waiting for you.">
            <Table caption="Leave approvals" cols={[{ key: "employeeName", label: "Employee" }, { key: "leaveType", label: "Type" }, { key: "startDate", label: "From" }, { key: "endDate", label: "To" }, { key: "days", label: "Days" }, { key: "status", label: "Stage", render: (r) => <Badge tone={statusTone(r.status)}>{r.status.replace("_", " ")}</Badge> }, { key: "id", label: "Decision", render: (r) => <span className="flex gap-1"><Btn onClick={() => decideLeave.mutate({ id: r.id, decision: "approve" })} aria-label={`Approve leave for ${r.employeeName}`}>Approve</Btn><Btn variant="ghost" onClick={() => decideLeave.mutate({ id: r.id, decision: "reject" })} aria-label={`Reject leave for ${r.employeeName}`}>Reject</Btn></span> }]} rows={leave.data?.data ?? []} />
          </QueryState>
        </Card>
        <Card title="Attendance corrections">
          <QueryState q={corr} empty="No corrections are waiting for you.">
            <Table caption="Correction approvals" cols={[{ key: "employeeName", label: "Employee" }, { key: "workDate", label: "Date" }, { key: "requestedCheckIn", label: "In", render: (r) => new Date(r.requestedCheckIn).toLocaleString() }, { key: "requestedCheckOut", label: "Out", render: (r) => new Date(r.requestedCheckOut).toLocaleString() }, { key: "reason", label: "Reason" }, { key: "id", label: "Decision", render: (r) => <span className="flex gap-1"><Btn onClick={() => decideCorr.mutate({ id: r.id, decision: "approved" })}>Approve</Btn><Btn variant="ghost" onClick={() => decideCorr.mutate({ id: r.id, decision: "rejected" })}>Reject</Btn></span> }]} rows={corr.data?.data ?? []} />
          </QueryState>
        </Card>
      </div>
    </>
  );
}
