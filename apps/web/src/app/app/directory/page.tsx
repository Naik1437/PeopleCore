"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, Field, PageTitle, Pager, QueryState, Table, inputCls } from "@/components/ui";
import { useSession } from "@/lib/session";

export default function DirectoryPage() {
  const { api } = useSession();
  const [page, setPage] = useState(1);
  const [term, setTerm] = useState("");
  const dir = useQuery({ queryKey: ["directory", page, term], queryFn: () => api(`/employees/directory?page=${page}&pageSize=15&q=${encodeURIComponent(term)}`) });
  const chart = useQuery({ queryKey: ["org-chart"], queryFn: () => api("/org/chart") });
  return (
    <>
      <PageTitle sub="Names, titles and work contact details only.">Directory</PageTitle>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title="People">
            <form role="search" className="mb-3 max-w-xs" onSubmit={(e) => e.preventDefault()}>
              <Field label="Search by name or title" name="q"><input id="q" name="q" className={inputCls} value={term} onChange={(e) => { setTerm(e.target.value); setPage(1); }} /></Field>
            </form>
            <QueryState q={dir} empty="No one matches your search.">
              <Table caption="Directory" cols={[{ key: "code", label: "Code" }, { key: "fullName", label: "Name" }, { key: "jobTitle", label: "Title" }, { key: "department", label: "Department" }, { key: "email", label: "Email" }]} rows={dir.data?.data ?? []} />
              <Pager meta={dir.data?.meta} onPage={setPage} />
            </QueryState>
          </Card>
        </div>
        <Card title="Reporting lines">
          <QueryState q={chart}>
            <ul className="max-h-96 overflow-auto text-sm" aria-label="Org chart">
              {(chart.data?.data ?? []).map((n: { id: string; fullName: string; jobTitle: string; depth: number }) => <li key={n.id} style={{ paddingLeft: `${n.depth * 14}px` }} className="py-0.5">{n.fullName} <span className="text-slate-500">· {n.jobTitle}</span></li>)}
            </ul>
          </QueryState>
        </Card>
      </div>
    </>
  );
}
