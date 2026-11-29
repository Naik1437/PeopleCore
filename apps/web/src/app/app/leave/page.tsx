"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Badge, Btn, Card, Notice, PageTitle, Pager, QueryState, Table, statusTone } from "@/components/ui";
import { friendlyError } from "@/lib/api";
import { useSession } from "@/lib/session";

import { LeaveForm, leaveSchema as schema } from "@/components/LeaveForm";

export default function LeavePage() {
  const { api } = useSession();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const types = useQuery({ queryKey: ["leave-types"], queryFn: () => api("/leave/types") });
  const balances = useQuery({ queryKey: ["balances"], queryFn: () => api("/leave/balances") });
  const history = useQuery({ queryKey: ["leave-mine", page], queryFn: () => api(`/leave/requests?page=${page}&pageSize=10`) });
  const create = useMutation({
    mutationFn: (v: z.infer<typeof schema>) => api("/leave/requests", { method: "POST", body: v }),
    onSuccess: () => { setErr(""); setNote("Leave request submitted."); qc.invalidateQueries({ queryKey: ["leave-mine"] }); qc.invalidateQueries({ queryKey: ["balances"] }); },
    onError: (e) => { setNote(""); setErr(friendlyError(e)); },
  });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/leave/requests/${id}/cancel`, { method: "POST" }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["leave-mine"] }); qc.invalidateQueries({ queryKey: ["balances"] }); }, onError: (e) => setErr(friendlyError(e)) });

  return (
    <>
      <PageTitle sub="Requests count working days only (weekends and holidays are excluded).">Leave</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Balances">
          <QueryState q={balances}><Table caption="Leave balances" cols={[{ key: "name", label: "Type" }, { key: "entitled", label: "Entitled" }, { key: "used", label: "Used" }, { key: "remaining", label: "Remaining" }]} rows={balances.data?.data ?? []} /></QueryState>
        </Card>
        <Card title="New request">
          <LeaveForm types={types.data?.data ?? []} onSubmit={(v) => create.mutate(v)} pending={create.isPending} error={err} />
          {note && <div className="mt-2"><Notice kind="ok">{note}</Notice></div>}
        </Card>
      </div>
      <div className="mt-4">
        <Card title="My requests">
          <QueryState q={history} empty="You have not requested any leave yet.">
            <Table caption="My leave requests" cols={[{ key: "leaveType", label: "Type" }, { key: "startDate", label: "From" }, { key: "endDate", label: "To" }, { key: "days", label: "Days" }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status.replace("_", " ")}</Badge> }, { key: "id", label: "", render: (r) => (["pending_manager", "pending_hr", "approved"].includes(r.status) ? <Btn variant="ghost" onClick={() => cancel.mutate(r.id)}>Cancel</Btn> : null) }]} rows={history.data?.data ?? []} />
            <Pager meta={history.data?.meta} onPage={setPage} />
          </QueryState>
        </Card>
      </div>
    </>
  );
}
