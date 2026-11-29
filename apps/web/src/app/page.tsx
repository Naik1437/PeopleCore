"use client";
import { useState } from "react";
import { ApiError, login, loginSchema } from "@/lib/api";

export default function Home() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [message, setMessage] = useState("");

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
      await login(parsed.data);
      setStatus("ok");
      setMessage("Signed in. Role dashboards arrive in the next phase.");
    } catch (err) {
      setStatus("error");
      setMessage(err instanceof ApiError ? err.message : "Unable to reach the server");
    }
  }

  return (
    <main id="main" className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 p-6">
      <h1 className="text-2xl font-semibold">PeopleCore</h1>
      <p className="text-sm text-slate-600">Sign in with a synthetic account.</p>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-busy={status === "loading"}>
        {(["email", "password"] as const).map((f) => (
          <div key={f} className="flex flex-col gap-1">
            <label htmlFor={f} className="text-sm font-medium capitalize">{f}</label>
            <input id={f} name={f} type={f} autoComplete={f === "email" ? "username" : "current-password"} aria-invalid={!!errors[f]} aria-describedby={errors[f] ? `${f}-err` : undefined} className="rounded border border-slate-300 px-3 py-2" />
            {errors[f] && <span id={`${f}-err`} role="alert" className="text-sm text-red-700">{errors[f]}</span>}
          </div>
        ))}
        <button type="submit" disabled={status === "loading"} className="rounded bg-indigo-700 px-4 py-2 text-white disabled:opacity-60">
          {status === "loading" ? "Signing in…" : "Sign in"}
        </button>
      </form>
      {message && <p role={status === "error" ? "alert" : "status"} className={status === "error" ? "text-red-700" : "text-green-800"}>{message}</p>}
    </main>
  );
}
