import { useState } from "react";
import { Alert, Badge, Button, Card, Empty, ErrorAlert, Field, Hash, Loading, PageHeader, TxLink } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { backend, errorMessage } from "../lib/api.ts";
import { formatDateTime, formatNumber } from "../lib/format.ts";
import type { BatchSummary, SyncResult } from "../lib/types.ts";
import { describeTxError, sendAndWait } from "../lib/wallet.ts";
import { useAdmin } from "./AdminContext.tsx";
import { WalletPanel } from "./WalletPanel.tsx";

interface ActiveBatch { batchId: string; commitments: string[] }

/**
 * Moves approved registrations onto the on-chain voter list:
 * prepare a shuffled batch -> sign addVoters in MetaMask -> sync with the chain.
 */
export function Batches() {
  const { token, election, overview, wallet, refresh } = useAdmin();
  const batches = useAsync(() => backend.get<BatchSummary[]>("/api/admin/batches", token), [token]);
  const [size, setSize] = useState(100);
  const [active, setActive] = useState<ActiveBatch | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncResult | null>(null);

  const status = election.data?.onchain.status;
  const awaiting = overview.data?.awaitingBatch ?? 0;
  const canTransact = !!wallet.address && wallet.isOwner === true;

  async function step<T>(label: string, fn: () => Promise<T>, describe = errorMessage): Promise<T | undefined> {
    setBusy(label);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(describe(err));
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  const reloadAll = () => { batches.reload(); refresh(); };

  async function runSync() {
    const r = await step("sync", () => backend.post<SyncResult>("/api/admin/sync", {}, token));
    if (r) { setSync(r); reloadAll(); }
    return r;
  }

  async function prepare() {
    setTxHash(null);
    setSync(null);
    const b = await step("prepare", () => backend.post<ActiveBatch & { contractAddress: string }>("/api/admin/batches", { size }, token));
    if (b) { setActive({ batchId: b.batchId, commitments: b.commitments }); reloadAll(); }
  }

  async function submit(batch: ActiveBatch) {
    const hash = await step("submit", () => sendAndWait(() => wallet.contract().addVoters(batch.commitments)), describeTxError);
    if (!hash) return;
    setTxHash(hash);
    setActive(null);
    await runSync();
  }

  async function resume(batchId: string) {
    const b = await step("load", () => backend.get<ActiveBatch & { status: string }>(`/api/admin/batches/${batchId}`, token));
    if (b) { setActive({ batchId: b.batchId, commitments: b.commitments }); setTxHash(null); }
  }

  async function release(batchId: string) {
    if (!window.confirm("Release this batch? Only do this if its transaction was never sent or failed.")) return;
    const r = await step("release", () => backend.post<{ released: number }>(`/api/admin/batches/${batchId}/release`, {}, token));
    if (r) { if (active?.batchId === batchId) setActive(null); reloadAll(); }
  }

  return (
    <div className="stack-lg">
      <PageHeader
        title="Voter list"
        description="Add approved students to the eligible voter group on the blockchain. Commitments are submitted in shuffled batches so their on-chain order doesn't reveal registration order."
        actions={<Button onClick={runSync} loading={busy === "sync"}>Sync with blockchain</Button>}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {txHash && <Alert tone="success">Batch added on-chain: <TxLink hash={txHash} /></Alert>}
      {sync && (
        <Alert tone={sync.consistent ? "success" : "warning"} title={sync.consistent ? "Voter list in sync" : "Voter list mismatch"}>
          {sync.newlyOnchain} newly confirmed · {sync.onchainTotal} registrations on-chain · {sync.chainVoterCount} voters in the contract.
          {!sync.consistent && " The contract contains voters this system didn't add. Investigate before opening voting."}
        </Alert>
      )}

      <Card title="Add approved students" description={`${formatNumber(awaiting)} approved registration${awaiting === 1 ? "" : "s"} waiting to be added.`}>
        <div className="stack">
          <WalletPanel />
          {status && status !== "Setup" ? (
            <Alert tone="info">Voting has opened, so the voter list is final.</Alert>
          ) : active ? (
            <div className="stack">
              <Alert tone="info" title={`Batch ready: ${active.commitments.length} commitments`}>
                Submit it with MetaMask. The registrations in this batch are locked until it's confirmed or released.
              </Alert>
              <details>
                <summary className="small">Show commitments</summary>
                <ol className="list-plain small" style={{ marginTop: 8 }}>{active.commitments.map((c) => <li key={c}><Hash value={c} head={12} tail={10} /></li>)}</ol>
              </details>
              <div className="row">
                <Button variant="primary" disabled={!canTransact} loading={busy === "submit"} onClick={() => submit(active)}>Submit with MetaMask</Button>
                <Button variant="ghost" onClick={() => release(active.batchId)} disabled={!!busy}>Release batch</Button>
              </div>
            </div>
          ) : (
            <form className="row" style={{ alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); prepare(); }}>
              <div style={{ width: 160 }}>
                <Field label="Batch size" htmlFor="size" hint="Up to 500">
                  <input id="size" className="input" type="number" min={1} max={500} value={size} onChange={(e) => setSize(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
                </Field>
              </div>
              <Button type="submit" variant="primary" disabled={awaiting === 0} loading={busy === "prepare"}>Prepare batch</Button>
            </form>
          )}
        </div>
      </Card>

      <Card title="Batches">
        {batches.loading ? <Loading /> : batches.error ? <ErrorAlert error={batches.error} /> : !batches.data?.length ? (
          <Empty>No batches yet.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Batch</th><th>Size</th><th>Status</th><th>Created</th><th className="right">Actions</th></tr></thead>
              <tbody>
                {batches.data.map((b) => (
                  <tr key={b.batchId}>
                    <td><Hash value={b.batchId} head={8} tail={4} /></td>
                    <td>{b.size}</td>
                    <td>
                      <Badge tone={b.status === "confirmed" ? "success" : b.status === "pending" ? "warning" : "neutral"}>
                        {b.status === "confirmed" ? "On-chain" : b.status === "pending" ? "Pending" : "Released"}
                      </Badge>
                    </td>
                    <td className="small">{formatDateTime(b.createdAt)} · {b.createdBy}</td>
                    <td className="right">
                      {b.status === "pending" && (
                        <div className="row" style={{ justifyContent: "flex-end" }}>
                          <Button size="sm" onClick={() => resume(b.batchId)} disabled={!!busy || status !== "Setup"}>Submit</Button>
                          <Button size="sm" variant="ghost" onClick={() => release(b.batchId)} disabled={!!busy}>Release</Button>
                        </div>
                      )}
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
