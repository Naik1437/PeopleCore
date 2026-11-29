"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Btn, Card, PageTitle, Pager, QueryState, Table } from "@/components/ui";
import { inr } from "@/lib/api";
import { useSession } from "@/lib/session";

export default function PayslipsPage() {
  const { api } = useSession();
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["payslips", page], queryFn: () => api(`/payslips?page=${page}&pageSize=12`) });
  const detail = useQuery({ queryKey: ["payslip", sel], queryFn: () => api(`/payslips/${sel}`), enabled: !!sel });
  return (
    <>
      <PageTitle sub="Only you (and authorised payroll staff) can see your payslips.">Payslips</PageTitle>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="My payslips">
          <QueryState q={list} empty="No payslips have been issued yet.">
            <Table caption="Payslips" cols={[{ key: "period", label: "Period", render: (r) => `${r.year}-${String(r.month).padStart(2, "0")}` }, { key: "gross", label: "Gross", render: (r) => inr(r.gross) }, { key: "net", label: "Net", render: (r) => inr(r.net) }, { key: "id", label: "", render: (r) => <Btn variant="ghost" onClick={() => setSel(r.id)}>View</Btn> }]} rows={list.data?.data ?? []} />
            <Pager meta={list.data?.meta} onPage={setPage} />
          </QueryState>
        </Card>
        {sel && (
          <Card title="Payslip detail">
            <QueryState q={{ ...detail, data: undefined }}>
              {detail.data && (
                <div className="text-sm">
                  <p className="mb-2 font-medium">{detail.data.data.fullName} · {detail.data.data.year}-{String(detail.data.data.month).padStart(2, "0")}</p>
                  <table className="w-full"><tbody>
                    {(detail.data.data.breakdown as { name: string; amount: string; kind: string }[]).map((l, i) => <tr key={i} className="border-b"><td className="py-1">{l.name}</td><td className="py-1 text-right">{l.kind === "deduction" ? `-${inr(l.amount)}` : inr(l.amount)}</td></tr>)}
                    <tr><td className="pt-2 font-medium">Gross</td><td className="pt-2 text-right">{inr(detail.data.data.gross)}</td></tr>
                    <tr><td className="font-medium">Deductions</td><td className="text-right">-{inr(detail.data.data.totalDeductions)}</td></tr>
                    <tr><td className="pt-1 text-base font-semibold">Net pay</td><td className="pt-1 text-right text-base font-semibold" data-testid="net-pay">{inr(detail.data.data.net)}</td></tr>
                  </tbody></table>
                  <p className="mt-2 text-xs text-slate-500">Calculation fingerprint: {String(detail.data.data.calcHash).slice(0, 16)}…</p>
                </div>
              )}
            </QueryState>
          </Card>
        )}
      </div>
    </>
  );
}
