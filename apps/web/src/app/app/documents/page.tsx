"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge, Btn, Card, Field, Notice, PageTitle, QueryState, Table, inputCls } from "@/components/ui";
import { friendlyError } from "@/lib/api";
import { useSession } from "@/lib/session";

const MIMES = ["application/pdf", "image/png", "image/jpeg", "text/plain"];
const toBase64 = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] ?? ""); r.onerror = () => rej(r.error); r.readAsDataURL(f); });

export default function DocumentsPage() {
  const { api } = useSession();
  const qc = useQueryClient();
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const [fileErr, setFileErr] = useState("");
  const docs = useQuery({ queryKey: ["documents"], queryFn: () => api("/documents?pageSize=50") });
  const upload = useMutation({
    mutationFn: async (f: File) => api("/documents", { method: "POST", body: { name: f.name, mime: f.type, contentBase64: await toBase64(f) } }),
    onSuccess: () => { setErr(""); setOk("Document uploaded."); qc.invalidateQueries({ queryKey: ["documents"] }); },
    onError: (e) => { setOk(""); setErr(friendlyError(e)); },
  });
  async function download(id: string, name: string) {
    try {
      const res = await api<Response>(`/documents/${id}/download`, { raw: true });
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setErr(friendlyError(e)); }
  }
  return (
    <>
      <PageTitle sub="Private to you and HR. Allowed: PDF, PNG, JPEG, plain text up to 1 MB.">Documents</PageTitle>
      <div className="grid gap-4">
        <Card title="Upload">
          <form noValidate onSubmit={(e) => { e.preventDefault(); const f = (e.currentTarget.elements.namedItem("file") as HTMLInputElement).files?.[0]; if (!f) return setFileErr("Choose a file"); if (!MIMES.includes(f.type)) return setFileErr("Unsupported file type"); if (f.size > 1_048_576) return setFileErr("File is larger than 1 MB"); setFileErr(""); upload.mutate(f); }} className="flex flex-col gap-3">
            <Field label="File" name="file" error={fileErr}><input id="file" name="file" type="file" className={inputCls} /></Field>
            <div><Btn type="submit" disabled={upload.isPending}>{upload.isPending ? "Uploading…" : "Upload"}</Btn></div>
            {ok && <Notice kind="ok">{ok}</Notice>}{err && <Notice kind="error">{err}</Notice>}
          </form>
        </Card>
        <Card title="My documents">
          <QueryState q={docs} empty="You have no documents.">
            <Table caption="Documents" cols={[{ key: "name", label: "Name" }, { key: "mime", label: "Type" }, { key: "size", label: "Bytes" }, { key: "visibility", label: "Visibility", render: (r) => <Badge>{r.visibility}</Badge> }, { key: "id", label: "", render: (r) => <Btn variant="ghost" onClick={() => download(r.id, r.name)}>Download</Btn> }]} rows={docs.data?.data ?? []} />
          </QueryState>
        </Card>
      </div>
    </>
  );
}
