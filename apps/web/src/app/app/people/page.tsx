"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Badge, Btn, Card, Field, Notice, PageTitle, Pager, QueryState, Table, inputCls, statusTone, useZodForm } from "@/components/ui";
import { friendlyError } from "@/lib/api";
import { can, useSession } from "@/lib/session";

const NEXT: Record<string, string[]> = { onboarding: ["active"], active: ["offboarding"], offboarding: ["terminated", "active"], terminated: [] };
const schema = z.object({
  fullName: z.string().trim().min(2, "Name must be at least 2 characters"),
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Hire date is required"),
  jobTitle: z.string().trim().min(2, "Job title is required"),
  departmentId: z.string().optional(),
  managerId: z.string().optional(),
});

export default function PeoplePage() {
  const { me, api } = useSession();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const [term, setTerm] = useState("");
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [tasksFor, setTasksFor] = useState<string | null>(null);
  const form = useZodForm(schema);
  const list = useQuery({ queryKey: ["people", page, status, term], queryFn: () => api(`/employees?page=${page}&pageSize=10${status ? `&status=${status}` : ""}${term ? `&q=${encodeURIComponent(term)}` : ""}`) });
  const depts = useQuery({ queryKey: ["departments"], queryFn: () => api("/departments") });
  const tasks = useQuery({ queryKey: ["tasks", tasksFor], queryFn: () => api(`/employees/${tasksFor}/onboarding`), enabled: !!tasksFor });
  const refresh = () => qc.invalidateQueries({ queryKey: ["people"] });
  const create = useMutation({
    mutationFn: (b: z.infer<typeof schema>) => api("/employees", { method: "POST", body: { ...b, departmentId: b.departmentId || null, managerId: b.managerId || null } }),
    onSuccess: (r) => { setMsg({ kind: "ok", text: `Created ${r.data.fullName} (${r.data.code}) — onboarding checklist started.` }); refresh(); },
    onError: (e) => form.setFormError(friendlyError(e)),
  });
  const move = useMutation({ mutationFn: (v: { id: string; to: string }) => api(`/employees/${v.id}/transition`, { method: "POST", body: { to: v.to } }), onSuccess: refresh, onError: (e) => setMsg({ kind: "error", text: friendlyError(e) }) });
  const toggle = useMutation({ mutationFn: (v: { id: string; done: boolean }) => api(`/onboarding-tasks/${v.id}`, { method: "PATCH", body: { done: v.done } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["tasks", tasksFor] }) });

  return (
    <>
      <PageTitle sub="Employee lifecycle: onboarding → active → offboarding → terminated.">People</PageTitle>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4">
        <Card title="Add an employee (starts onboarding)">
          <form noValidate className="grid gap-3 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); const v = form.parse(e.currentTarget); if (v) create.mutate(v); }}>
            <Field label="Full name" name="fullName" error={form.errors.fullName} />
            <Field label="Work email" name="email" error={form.errors.email} />
            <Field label="Job title" name="jobTitle" error={form.errors.jobTitle} />
            <Field label="Hire date" name="hireDate" error={form.errors.hireDate}><input id="hireDate" name="hireDate" type="date" className={inputCls} /></Field>
            <Field label="Department" name="departmentId"><select id="departmentId" name="departmentId" className={inputCls} defaultValue=""><option value="">None</option>{(depts.data?.data ?? []).map((d: { id: string; name: string }) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
            <Field label="Manager" name="managerId"><select id="managerId" name="managerId" className={inputCls} defaultValue=""><option value="">None</option>{(list.data?.data ?? []).map((p: { id: string; fullName: string }) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></Field>
            <div className="md:col-span-3">{form.formError && <Notice kind="error">{form.formError}</Notice>}<Btn type="submit" disabled={create.isPending}>{create.isPending ? "Creating…" : "Create employee"}</Btn></div>
          </form>
        </Card>
        <Card title="Employees">
          <div className="mb-3 flex flex-wrap gap-3">
            <Field label="Search" name="search"><input id="search" className={inputCls} value={term} onChange={(e) => { setTerm(e.target.value); setPage(1); }} /></Field>
            <Field label="Status" name="status"><select id="status" className={inputCls} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">All</option>{Object.keys(NEXT).map((s) => <option key={s}>{s}</option>)}</select></Field>
          </div>
          <QueryState q={list} empty="No employees match.">
            <Table caption="Employees" cols={[{ key: "code", label: "Code" }, { key: "fullName", label: "Name" }, { key: "department", label: "Department" }, { key: "managerName", label: "Manager" }, { key: "hireDate", label: "Hired" }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { key: "id", label: "Actions", render: (r) => <span className="flex flex-wrap gap-1"><Btn variant="ghost" onClick={() => setTasksFor(r.id)}>Checklist</Btn>{can.hr(me!.role) && NEXT[r.status]?.map((to) => <Btn key={to} variant={to === "terminated" ? "danger" : "ghost"} onClick={() => { if (to !== "terminated" || confirm(`Terminate ${r.fullName}? This disables their account.`)) move.mutate({ id: r.id, to }); }}>{`Move to ${to}`}</Btn>)}</span> }]} rows={list.data?.data ?? []} />
            <Pager meta={list.data?.meta} onPage={setPage} />
          </QueryState>
        </Card>
        {tasksFor && (
          <Card title="Onboarding / offboarding checklist" actions={<Btn variant="ghost" onClick={() => setTasksFor(null)}>Close</Btn>}>
            <QueryState q={tasks} empty="No tasks.">
              <ul className="text-sm">{(tasks.data?.data ?? []).map((t: { id: string; title: string; kind: string; done: boolean }) => <li key={t.id} className="flex items-center gap-2 border-b py-1"><input id={`t-${t.id}`} type="checkbox" checked={t.done} onChange={(e) => toggle.mutate({ id: t.id, done: e.target.checked })} /><label htmlFor={`t-${t.id}`}>{t.title}</label><Badge>{t.kind}</Badge></li>)}</ul>
            </QueryState>
          </Card>
        )}
      </div>
    </>
  );
}
