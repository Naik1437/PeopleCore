// Warm the target (serverless functions + scale-to-zero DB) before the suite so cold starts are not misreported as functional failures.
export default async function globalSetup() {
  const api = process.env.E2E_API_URL ?? "http://localhost:4070";
  const base = process.env.E2E_BASE_URL ?? "http://localhost:3070";
  for (const url of [`${api}/ready`, `${api}/health`, `${base}/`]) {
    for (let i = 0; i < 4; i++) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
        if (r.ok) break;
      } catch {
        /* retry */
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
