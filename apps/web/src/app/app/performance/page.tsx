"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Badge, Btn, Card, Field, Notice, PageTitle, QueryState, Table, inputCls, statusTone, useZodForm } from "@/components/ui";
import { friendlyError } from "@/lib/api";
import { can, useSession } from "@/lib/session";

const schema = z.object({
  employeeId: z.string().min(1, "Choose an employee"),
  period: z.string().regex(/^\d{4}-(H1|H2|Q[1-4])$/, "Use a period like 2026-H2 or 2026-Q4"),
  rating: z.coerce.number().int().min(1, "Rating is 1 to 5").max(5, "Rating is 1 to 5"),
  comments: z.string().trim().min(5, "Add a few words of feedback").max(2000),
});

export default function PerformancePage() {
  const { me, api } = useSession();
  const qc = useQueryClient();
  const isReviewer = me!.role === "manager" || can.hr(me!.role);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const form = useZodForm(schema);
  const mine = useQuery({ queryKey: ["reviews-mine"], queryFn: () => api("/performance/reviews") });
  const team = useQuery({ queryKey: ["reviews-team"], queryFn: () => api("/performance/reviews?scope=team"), enabled: isReviewer });
  const people = useQuery({ queryKey: ["team-people"], queryFn: () => api("/employees?pageSize=100"), enabled: isReviewer });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["reviews-mine"] }); qc.invalidateQueries({ queryKey: ["reviews-team"] }); };
  const create = useMutation({ mutationFn: (b: z.infer<typeof schema>) => api("/performance/reviews", { method: "POST", body: b }), onSuccess: () => { setMsg({ kind: "ok", text: "Review saved as draft." }); refresh(); }, onError: (e) => form.setFormError(friendlyError(e)) });
  const submit = useMutation({ mutationFn: (id: string) => api(`/performance/reviews/${id}/submit`, { method: "POST" }), onSuccess: refresh, onError: (e) => setMsg({ kind: "error", text: friendlyError(e) }) });
  const ack = useMutation({ mutationFn: (id: string) => api(`/performance/reviews/${id}/acknowledge`, { method: "POST" }), onSuccess: refresh, onError: (e) => setMsg({ kind: "error", text: friendlyError(e) }) });
  const eligible = (people.data?.data ?? []).filter((p: { id: string }) => p.id !== me!.employeeId);

  return (
    <>
      <PageTitle sub="Reviews are visible to you once your manager submits them.">Performance</PageTitle>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="grid gap-4">
        <Card title="My reviews">
          <QueryState q={mine} empty="No reviews have been shared with you yet.">
            <Table caption="My reviews" cols={[{ key: "period", label: "Period" }, { key: "reviewerName", label: "Reviewer" }, { key: "rating", label: "Rating (1-5)" }, { key: "comments", label: "Feedback" }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { key: "id", label: "", render: (r) => (r.status === "submitted" ? <Btn onClick={() => ack.mutate(r.id)}>Acknowledge</Btn> : null) }]} rows={mine.data?.data ?? []} />
          </QueryState>
        </Card>
        {isReviewer && (
          <>
            <Card title="Write a review">
              <form noValidate className="grid gap-3 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); const v = form.parse(e.currentTarget); if (v) create.mutate(v); }}>
                <Field label="Employee" name="employeeId" error={form.errors.employeeId}>
                  <select id="employeeId" name="employeeId" className={inputCls} defaultValue=""><option value="">Select…</option>{eligible.map((p: { id: string; fullName: string }) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select>
                </Field>
                <Field label="Period" name="period" error={form.errors.period} hint="e.g. 2026-H2"><input id="period" name="period" className={inputCls} /></Field>
                <Field label="Rating (1-5)" name="rating" error={form.errors.rating}><input id="rating" name="rating" type="number" min={1} max={5} className={inputCls} /></Field>
                <Field label="Feedback" name="comments" error={form.errors.comments}><textarea id="comments" name="comments" rows={2} className={inputCls} /></Field>
                <div className="md:col-span-2">{form.formError && <Notice kind="error">{form.formError}</Notice>}<Btn type="submit" disabled={create.isPending}>Save draft</Btn></div>
              </form>
            </Card>
            <Card title="Team reviews">
              <QueryState q={team} empty="No team reviews yet.">
                <Table caption="Team reviews" cols={[{ key: "employeeName", label: "Employee" }, { key: "period", label: "Period" }, { key: "rating", label: "Rating" }, { key: "status", label: "Status", render: (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge> }, { key: "id", label: "", render: (r) => (r.status === "draft" ? <Btn onClick={() => submit.mutate(r.id)}>Submit</Btn> : null) }]} rows={team.data?.data ?? []} />
              </QueryState>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
