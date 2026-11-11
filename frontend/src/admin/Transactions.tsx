import { useState } from "react";
import { Badge, Card, Empty, ErrorAlert, Hash, Loading, PageHeader, Stat, TxLink } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { backend } from "../lib/api.ts";
import { formatNumber } from "../lib/format.ts";
import type { JobStatus, RelayerJobs } from "../lib/types.ts";
import { RELAYER_ERROR_TEXT } from "../lib/vote.ts";
import { useAdmin } from "./AdminContext.tsx";

const TABS: { key: JobStatus | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "queued", label: "Waiting" },
  { key: "submitted", label: "Submitted" },
  { key: "confirmed", label: "Confirmed" },
  { key: "failed", label: "Failed" }
];

const STATUS: Record<JobStatus, { label: string; tone: "neutral" | "info" | "success" | "danger" }> = {
  queued: { label: "Waiting", tone: "neutral" },
  submitted: { label: "Submitted", tone: "info" },
  confirmed: { label: "Confirmed", tone: "success" },
  failed: { label: "Failed", tone: "danger" }
};

/** Status of votes going through the relayer. Shows no voter details or times, by design. */
export function Transactions() {
  const { token } = useAdmin();
  const [tab, setTab] = useState<JobStatus | "all">("all");
  const data = useAsync(() => {
    const params = new URLSearchParams({ limit: "100" });
    if (tab !== "all") params.set("status", tab);
    return backend.get<RelayerJobs>(`/api/admin/transactions?${params}`, token);
  }, [tab, token], 10_000);

  const counts = data.data?.counts;
  const jobs = data.data?.jobs ?? [];

  return (
    <div className="stack-lg">
      <PageHeader
        title="Transactions"
        description="Votes passing through the relayer, most recent first. Voter details and exact times are not shown, so votes can't be matched to students."
      />

      {data.error ? <ErrorAlert error={data.error} title="Couldn't read transaction status" /> : null}

      <div className="grid grid-4">
        <Stat label="Waiting" value={formatNumber(counts?.queued ?? 0)} />
        <Stat label="Submitted" value={formatNumber(counts?.submitted ?? 0)} />
        <Stat label="Confirmed" value={formatNumber(counts?.confirmed ?? 0)} />
        <Stat label="Failed" value={formatNumber(counts?.failed ?? 0)} />
      </div>

      <Card>
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} className={`tab ${tab === t.key ? "active" : ""}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>

        {data.loading ? <Loading /> : !jobs.length ? (
          <Empty>No transactions here.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Job</th><th>Status</th><th>Transaction</th><th>Block</th><th>Attempts</th><th>Details</th></tr></thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td><Hash value={j.id} head={8} tail={4} /></td>
                    <td><Badge tone={STATUS[j.status].tone}>{STATUS[j.status].label}</Badge></td>
                    <td>{j.txHash ? <TxLink hash={j.txHash} /> : "—"}</td>
                    <td>{j.blockNumber ?? "—"}</td>
                    <td>{j.attempts}</td>
                    <td>
                      <div className="row">
                        {j.stuck && <Badge tone="warning">Taking too long</Badge>}
                        {j.error && <span className="subtle">{RELAYER_ERROR_TEXT[j.error] ?? j.error}</span>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
