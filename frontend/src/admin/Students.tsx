import { useState } from "react";
import { Alert, Badge, Button, Card, Empty, ErrorAlert, Loading, PageHeader } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { backend, errorMessage } from "../lib/api.ts";
import type { StudentProfile } from "../lib/types.ts";
import { useAdmin } from "./AdminContext.tsx";

const PAGE = 50;

export function Students() {
  const { token, refresh } = useAdmin();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [skip, setSkip] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "warning" | "danger"; text: string } | null>(null);

  const list = useAsync(() => {
    const params = new URLSearchParams({ limit: String(PAGE), skip: String(skip) });
    if (query) params.set("search", query);
    return backend.get<{ total: number; items: (StudentProfile & { blocked: boolean })[] }>(`/api/admin/students?${params}`, token);
  }, [query, skip, token]);

  async function toggle(s: StudentProfile & { blocked: boolean }) {
    const blocking = !s.blocked;
    if (blocking && !window.confirm(`Block ${s.name} (${s.universityId}) from registering? Any registration not yet on-chain will be rejected.`)) return;
    setBusy(s.universityId);
    setNotice(null);
    try {
      const r = await backend.patch<{ warning: string | null }>(`/api/admin/students/${encodeURIComponent(s.universityId)}`, { blocked: blocking }, token);
      setNotice(r.warning ? { tone: "warning", text: r.warning } : { tone: "success", text: `${s.universityId} ${blocking ? "blocked" : "unblocked"}.` });
      list.reload();
      refresh();
    } catch (err) {
      setNotice({ tone: "danger", text: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Students" description="Students who have signed in. Eligibility comes from the university's records; blocking is an administrator override." />
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      <Card>
        <form className="row" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); setSkip(0); setQuery(search.trim()); }}>
          <input className="input" style={{ width: 260 }} placeholder="Search by ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button type="submit" size="sm">Search</Button>
          {query && <Button type="button" size="sm" variant="ghost" onClick={() => { setSearch(""); setQuery(""); }}>Clear</Button>}
        </form>
        {list.loading ? <Loading /> : list.error ? <ErrorAlert error={list.error} /> : !list.data?.items.length ? (
          <Empty>No students found.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Student</th><th>Program</th><th>Eligibility</th><th className="right">Access</th></tr></thead>
              <tbody>
                {list.data.items.map((s) => (
                  <tr key={s.universityId}>
                    <td><div>{s.name}</div><div className="subtle">{s.universityId}</div></td>
                    <td className="small">{s.program}</td>
                    <td>{s.eligible ? <Badge tone="success">Eligible</Badge> : <Badge tone="warning">Not eligible</Badge>}</td>
                    <td className="right">
                      <div className="row" style={{ justifyContent: "flex-end" }}>
                        {s.blocked && <Badge tone="danger">Blocked</Badge>}
                        <Button size="sm" variant={s.blocked ? "secondary" : "danger"} loading={busy === s.universityId} onClick={() => toggle(s)}>{s.blocked ? "Unblock" : "Block"}</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && list.data.total > PAGE && (
          <div className="row-between" style={{ marginTop: 16 }}>
            <span className="subtle">{skip + 1}–{Math.min(skip + PAGE, list.data.total)} of {list.data.total}</span>
            <div className="row">
              <Button size="sm" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - PAGE))}>Previous</Button>
              <Button size="sm" disabled={skip + PAGE >= list.data.total} onClick={() => setSkip(skip + PAGE)}>Next</Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
