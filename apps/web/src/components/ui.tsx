"use client";
import { useState } from "react";
import type { z } from "zod";
import { friendlyError } from "@/lib/api";

export type Row = Record<string, any>;  

export function Card({ title, children, actions }: { title?: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      {(title || actions) && <div className="mb-3 flex items-center justify-between gap-2">{title && <h2 className="text-base font-semibold">{title}</h2>}{actions}</div>}
      {children}
    </section>
  );
}

export function PageTitle({ children, sub }: { children: React.ReactNode; sub?: string }) {
  return <header className="mb-4"><h1 className="text-xl font-semibold">{children}</h1>{sub && <p className="text-sm text-slate-600">{sub}</p>}</header>;
}

export function Btn({ variant = "primary", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  const cls = { primary: "bg-indigo-700 text-white hover:bg-indigo-800", ghost: "border border-slate-300 bg-white hover:bg-slate-100", danger: "bg-red-700 text-white hover:bg-red-800" }[variant];
  return <button {...p} className={`rounded px-3 py-1.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-60 ${cls} ${p.className ?? ""}`} />;
}

export function Field({ label, name, error, children, hint }: { label: string; name: string; error?: string; children?: React.ReactNode; hint?: string }) {
  const input = children ?? <input id={name} name={name} className="w-full rounded border border-slate-300 px-2 py-1.5" aria-invalid={!!error} aria-describedby={error ? `${name}-err` : undefined} />;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={name} className="text-sm font-medium">{label}</label>
      {input}
      {hint && !error && <span className="text-xs text-slate-500">{hint}</span>}
      {error && <span id={`${name}-err`} role="alert" className="text-sm text-red-700">{error}</span>}
    </div>
  );
}
export const inputCls = "w-full rounded border border-slate-300 px-2 py-1.5";

export function Badge({ children, tone = "slate" }: { children: React.ReactNode; tone?: "slate" | "green" | "amber" | "red" | "blue" }) {
  const t = { slate: "bg-slate-100 text-slate-800", green: "bg-green-100 text-green-900", amber: "bg-amber-100 text-amber-900", red: "bg-red-100 text-red-900", blue: "bg-blue-100 text-blue-900" }[tone];
  return <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
}
export const statusTone = (s: string) => (["approved", "completed", "active", "closed", "sent", "acknowledged", "delivered"].includes(s) ? "green" : ["rejected", "failed", "terminated", "cancelled", "bounced"].includes(s) ? "red" : ["pending_manager", "pending_hr", "pending", "processing", "draft", "onboarding", "offboarding", "open", "auto_closed"].includes(s) ? "amber" : "slate") as "green" | "red" | "amber" | "slate";

/** Standard loading / error / empty handling for any query. */
export function QueryState({ q, empty = "Nothing to show yet.", children }: { q: { isLoading: boolean; isError: boolean; error: unknown; data: unknown; refetch?: () => void }; empty?: string; children: React.ReactNode }) {
  if (q.isLoading) return <p role="status" className="animate-pulse text-sm text-slate-600">Loading…</p>;
  if (q.isError) return <p role="alert" className="text-sm text-red-700">{friendlyError(q.error)} {q.refetch && <button className="underline" onClick={() => q.refetch?.()}>Retry</button>}</p>;
  const d = q.data as { data?: unknown[] } | undefined;
  if (Array.isArray(d?.data) && d.data.length === 0) return <p className="text-sm text-slate-600">{empty}</p>;
  return <>{children}</>;
}

export function Table({ cols, rows, caption }: { cols: { key: string; label: string; render?: (r: Row) => React.ReactNode }[]; rows: Row[]; caption?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead><tr className="border-b text-xs uppercase text-slate-500">{cols.map((c) => <th key={c.key} scope="col" className="px-2 py-1.5">{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={String(r.id ?? i)} className="border-b last:border-0">{cols.map((c) => <td key={c.key} className="px-2 py-1.5 align-top">{c.render ? c.render(r) : String(r[c.key] ?? "—")}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Pager({ meta, onPage }: { meta?: { page: number; totalPages: number; total: number }; onPage: (p: number) => void }) {
  if (!meta || meta.totalPages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="mt-3 flex items-center gap-2 text-sm">
      <Btn variant="ghost" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Previous</Btn>
      <span>Page {meta.page} of {meta.totalPages} ({meta.total})</span>
      <Btn variant="ghost" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>Next</Btn>
    </nav>
  );
}

/** zod-validated form state with first-error-per-field display. */
export function useZodForm<S extends z.ZodTypeAny>(schema: S) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  return {
    errors, formError, setFormError,
    parse(form: HTMLFormElement): z.infer<S> | null {
      const r = schema.safeParse(Object.fromEntries(new FormData(form)));
      if (!r.success) { const f: Record<string, string> = {}; for (const i of r.error.issues) f[String(i.path[0])] ??= i.message; setErrors(f); return null; }
      setErrors({}); setFormError(""); return r.data;
    },
  };
}

export function Notice({ kind, children }: { kind: "ok" | "error"; children: React.ReactNode }) {
  return <p role={kind === "error" ? "alert" : "status"} className={`text-sm ${kind === "error" ? "text-red-700" : "text-green-800"}`}>{children}</p>;
}
