import { useState } from "react";
import { Alert, Badge, Button, Card, Empty, ErrorAlert, Field, Hash, Loading, PageHeader, RegistrationBadge } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { backend, errorMessage } from "../lib/api.ts";
import { formatDateTime } from "../lib/format.ts";
import type { AdminRegistration, RegistrationStatus } from "../lib/types.ts";
import { useAdmin } from "./AdminContext.tsx";

const TABS: { key: RegistrationStatus | "all"; label: string }[] = [
  { key: "submitted", label: "Awaiting review" },
  { key: "approved", label: "Approved" },
  { key: "onchain", label: "On-chain" },
  { key: "rejected", label: "Rejected" },
  { key: "all", label: "All" }
];
const PAGE = 50;

export function Registrations() {
  const { token, refresh } = useAdmin();
  const [tab, setTab] = useState<RegistrationStatus | "all">("submitted");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [skip, setSkip] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const list = useAsync(() => {
    const params = new URLSearchParams({ limit: String(PAGE), skip: String(skip) });
    if (tab !== "all") params.set("status", tab);
    if (query) params.set("search", query);
    return backend.get<{ total: number; items: AdminRegistration[] }>(`/api/admin/registrations?${params}`, token);
  }, [tab, query, skip, token]);

  const selectable = (r: AdminRegistration) => (r.status === "submitted" || r.status === "approved") && !r.batchId;
  const items = list.data?.items ?? [];
  const selectableIds = items.filter(selectable).map((r) => r.universityId);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));

  function switchTab(t: typeof tab) {
    setTab(t);
    setSkip(0);
    setSelected(new Set());
    setRejecting(false);
  }

  async function act(kind: "approve" | "reject") {
    setBusy(true);
    setNotice(null);
    try {
      const ids = [...selected];
      const r = kind === "approve"
        ? await backend.post<{ approved: number; skipped: number }>("/api/admin/registrations/approve", { universityIds: ids }, token)
        : await backend.post<{ rejected: number; skipped: number }>("/api/admin/registrations/reject", { universityIds: ids, reason: reason.trim() }, token);
      const done = "approved" in r ? r.approved : r.rejected;
      setNotice({ tone: "success", text: `${done} registration${done === 1 ? "" : "s"} ${kind === "approve" ? "approved" : "rejected"}${r.skipped ? `, ${r.skipped} skipped (not eligible, blocked or already processed)` : ""}.` });
      setSelected(new Set());
      setRejecting(false);
      setReason("");
      list.reload();
      refresh();
    } catch (err) {
      setNotice({ tone: "danger", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-lg">
      <PageHeader title="Registrations" description="Review students' voting identities. Approved registrations are added to the on-chain voter list from the Voter list page." />
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Card>
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} className={`tab ${tab === t.key ? "active" : ""}`} onClick={() => switchTab(t.key)}>{t.label}</button>
          ))}
        </div>

        <div className="row-between" style={{ marginBottom: 16 }}>
          <form className="row" onSubmit={(e) => { e.preventDefault(); setSkip(0); setQuery(search.trim()); }}>
            <input className="input" style={{ width: 240 }} placeholder="Search university ID" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Button type="submit" size="sm">Search</Button>
            {query && <Button type="button" size="sm" variant="ghost" onClick={() => { setSearch(""); setQuery(""); }}>Clear</Button>}
          </form>
          {selected.size > 0 && (
            <div className="row">
              <span className="subtle">{selected.size} selected</span>
              <Button variant="primary" size="sm" loading={busy && !rejecting} onClick={() => act("approve")}>Approve</Button>
              <Button variant="danger" size="sm" onClick={() => setRejecting((v) => !v)}>Reject…</Button>
            </div>
          )}
        </div>

        {rejecting && selected.size > 0 && (
          <form className="row" style={{ alignItems: "flex-end", marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); act("reject"); }}>
            <div style={{ flex: 1, minWidth: 240 }}>
              <Field label="Reason (shown to the student)" htmlFor="reason">
                <input id="reason" className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} required />
              </Field>
            </div>
            <Button type="submit" variant="danger" loading={busy} disabled={!reason.trim()}>Reject {selected.size}</Button>
          </form>
        )}

        {list.loading ? <Loading /> : list.error ? <ErrorAlert error={list.error} /> : items.length === 0 ? (
          <Empty>No registrations here.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input type="checkbox" aria-label="Select all" checked={allSelected} disabled={!selectableIds.length}
                      onChange={(e) => setSelected(e.target.checked ? new Set(selectableIds) : new Set())} />
                  </th>
                  <th>Student</th><th>Status</th><th>Commitment</th><th>Submitted</th><th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.universityId}>
                    <td>
                      <input type="checkbox" aria-label={`Select ${r.universityId}`} disabled={!selectable(r)} checked={selected.has(r.universityId)}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(r.universityId); else next.delete(r.universityId);
                          setSelected(next);
                        }} />
                    </td>
                    <td><div>{r.name ?? "—"}</div><div className="subtle">{r.universityId} · {r.program}</div></td>
                    <td><RegistrationBadge status={r.status} /></td>
                    <td><Hash value={r.commitment} /></td>
                    <td className="small">{formatDateTime(r.submittedAt)}</td>
                    <td>
                      <div className="row">
                        {r.blocked && <Badge tone="danger">Blocked</Badge>}
                        {r.eligible === false && <Badge tone="warning">Ineligible</Badge>}
                        {r.batchId && r.status === "approved" && <Badge tone="info">In batch</Badge>}
                        {r.rejectionReason && <span className="subtle">{r.rejectionReason}</span>}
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
