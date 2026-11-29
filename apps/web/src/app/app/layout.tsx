"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { navFor, useSession } from "@/lib/session";

const ROLE_LABEL: Record<string, string> = { employee: "Employee", manager: "Manager", hr_officer: "HR officer", payroll_specialist: "Payroll specialist", administrator: "Administrator" };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { me, ready, signOut } = useSession();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => { if (ready && !me) router.replace("/"); }, [ready, me, router]);
  if (!ready || !me) return <p role="status" className="p-6 text-sm text-slate-600">Loading…</p>;
  const nav = navFor(me.role);
  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col gap-4 p-4 md:flex-row">
      <aside className="md:w-52 md:shrink-0">
        <div className="mb-3">
          <p className="text-lg font-semibold">PeopleCore</p>
          <p className="text-xs text-slate-600" data-testid="whoami">{me.fullName ?? me.email} · {ROLE_LABEL[me.role]}</p>
        </div>
        <nav aria-label="Main" className="flex flex-wrap gap-1 md:flex-col">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} aria-current={path === n.href ? "page" : undefined} className={`rounded px-3 py-1.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${path === n.href ? "bg-indigo-700 text-white" : "hover:bg-slate-200"}`}>{n.label}</Link>
          ))}
          <button onClick={async () => { await signOut(); router.replace("/"); }} className="rounded px-3 py-1.5 text-left text-sm hover:bg-slate-200">Sign out</button>
        </nav>
      </aside>
      <main id="main" className="min-w-0 flex-1">{children}</main>
    </div>
  );
}
