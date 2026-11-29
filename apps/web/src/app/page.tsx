"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { loginSchema, friendlyError } from "@/lib/api";
import { useSession } from "@/lib/session";

export default function Home() {
  const router = useRouter();
  const { signIn, me, ready } = useSession();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [message, setMessage] = useState("");

  useEffect(() => { if (ready && me) router.replace("/app"); }, [ready, me, router]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = loginSchema.safeParse(Object.fromEntries(new FormData(e.currentTarget)));
    if (!parsed.success) {
      const first: Record<string, string> = {};
      for (const i of parsed.error.issues) first[String(i.path[0])] ??= i.message;
      setErrors(first);
      return;
    }
    setErrors({});
    setStatus("loading");
    try {
      await signIn(parsed.data);
      router.replace("/app");
    } catch (err) {
      setStatus("error");
      setMessage(friendlyError(err));
    }
  }

  return (
    <main id="main" className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">PeopleCore</h1>
      <p className="text-sm text-slate-600">Sign in with a synthetic demo account. No real employee data is used.</p>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-busy={status === "loading"}>
        {(["email", "password"] as const).map((f) => (
          <div key={f} className="flex flex-col gap-1">
            <label htmlFor={f} className="text-sm font-medium capitalize">{f}</label>
            <input id={f} name={f} type={f} autoComplete={f === "email" ? "username" : "current-password"} aria-invalid={!!errors[f]} aria-describedby={errors[f] ? `${f}-err` : undefined} className="rounded border border-slate-300 px-3 py-2" />
            {errors[f] && <span id={`${f}-err`} role="alert" className="text-sm text-red-700">{errors[f]}</span>}
          </div>
        ))}
        <button type="submit" disabled={status === "loading"} className="rounded bg-indigo-700 px-4 py-2 text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-60">
          {status === "loading" ? "Signing in…" : "Sign in"}
        </button>
      </form>
      {status === "error" && <p role="alert" className="text-red-700">{message}</p>}
    </main>
  );
}
