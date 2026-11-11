import { useState } from "react";
import { Link } from "react-router";
import { AddressLink, Alert, Badge, Button, Card, ElectionStatusBadge, ErrorAlert, Field, Loading, PageHeader, Stat, TxLink } from "../components/ui.tsx";
import { config } from "../config.ts";
import { useAsync } from "../hooks/useAsync.ts";
import { useNow } from "../hooks/useNow.ts";
import { DURATION_PRESETS, MAX_DURATION_SECONDS, MIN_DURATION_SECONDS, describeDuration, effectiveStatus, formatRemaining } from "../lib/countdown.ts";
import { formatDateTime, formatNumber } from "../lib/format.ts";
import type { RelayerHealth } from "../lib/types.ts";
import { describeTxError, sendAndWait } from "../lib/wallet.ts";
import { useAdmin } from "./AdminContext.tsx";
import { WalletPanel } from "./WalletPanel.tsx";

export function Overview() {
  const { election, overview, wallet, refresh } = useAdmin();
  // /health answers 503 *with* a status body when unhealthy, so read it directly.
  const relayer = useAsync(async () => (await (await fetch(`${config.relayerUrl}/health`, { credentials: "omit" })).json()) as RelayerHealth, [], 30_000);

  const now = useNow();
  const [candidateName, setCandidateName] = useState("");
  const [durationChoice, setDurationChoice] = useState<string>(String(DURATION_PRESETS[1].seconds));
  const [customAmount, setCustomAmount] = useState("30");
  const [customUnit, setCustomUnit] = useState<"60" | "3600" | "86400">("60");
  const [tx, setTx] = useState<{ busy: string | null; error: string | null; hash: string | null }>({ busy: null, error: null, hash: null });

  if (election.loading || overview.loading) return <Loading />;
  if (election.error) return <ErrorAlert error={election.error} title="Couldn't read the election" />;
  const onchain = election.data!.onchain;
  const ov = overview.data;
  const canTransact = !!wallet.address && wallet.isOwner === true;
  const status = effectiveStatus(onchain.status, onchain.votingEndsAt, now);
  const endsAtIso = onchain.votingEndsAt ? new Date(onchain.votingEndsAt * 1000).toISOString() : null;
  const durationSeconds = durationChoice === "custom" ? Math.round(Number(customAmount) * Number(customUnit)) : Number(durationChoice);
  const durationValid = Number.isFinite(durationSeconds) && durationSeconds >= MIN_DURATION_SECONDS && durationSeconds <= MAX_DURATION_SECONDS;

  async function run(label: string, fn: () => Promise<string>) {
    setTx({ busy: label, error: null, hash: null });
    try {
      const hash = await fn();
      setTx({ busy: null, error: null, hash });
      refresh();
      return true;
    } catch (err) {
      setTx({ busy: null, error: describeTxError(err), hash: null });
      return false;
    }
  }

  const voters = Number(onchain.voterCount);
  const openBlockers = [
    onchain.candidates.length < 2 && "Add at least two candidates.",
    voters === 0 && "Add at least one voter to the voter list.",
    (ov?.awaitingBatch ?? 0) + (ov?.pendingBatches ?? 0) > 0 && "Some approved students are not on the voter list yet. They will not be able to vote."
  ].filter(Boolean) as string[];

  return (
    <div className="stack-lg">
      <PageHeader title={onchain.name} description="Election overview" actions={<ElectionStatusBadge status={status} />} />

      <div className="grid grid-4">
        <Stat label="Awaiting review" value={formatNumber(ov?.registrations.submitted ?? 0)} hint={<Link to="/admin/registrations">Review registrations</Link>} />
        <Stat label="Approved, not yet on-chain" value={formatNumber((ov?.registrations.approved ?? 0))} hint={<Link to="/admin/batches">Update voter list</Link>} />
        <Stat label="Voters on-chain" value={formatNumber(voters)} />
        <Stat label="Votes cast" value={formatNumber(onchain.totalVotes)} />
      </div>

      <div className="grid grid-2">
        <Card title="Blockchain">
          <dl className="kv">
            <dt>Voting contract</dt><dd><AddressLink address={onchain.contractAddress} /></dd>
            <dt>Chain</dt><dd>{onchain.chainId}</dd>
            <dt>Semaphore group</dt><dd>#{onchain.groupId}</dd>
            <dt>Last read at block</dt><dd>{onchain.blockNumber}</dd>
          </dl>
        </Card>
        <Card title="Relayer" actions={relayer.data ? (relayer.data.acceptingVotes ? <Badge tone="success">Accepting votes</Badge> : <Badge tone="danger">Not accepting votes</Badge>) : relayer.error ? <Badge tone="danger">Unreachable</Badge> : null}>
          {relayer.loading ? <p className="muted small">Checking…</p> : relayer.data ? (
            <dl className="kv">
              <dt>RPC</dt><dd>{relayer.data.rpcReachable ? "Reachable" : "Unreachable"}</dd>
              <dt>Gas wallet</dt><dd>{relayer.data.fundsLow ? <span style={{ color: "var(--danger)" }}>Balance low — top up</span> : "Funded"}</dd>
              <dt>Last check</dt><dd>{formatDateTime(relayer.data.lastCheckedAt)}</dd>
            </dl>
          ) : (
            <p className="muted small">The relayer couldn't be reached. Students won't be able to vote until it's running.</p>
          )}
        </Card>
      </div>

      <Card title="Election controls" description="These actions are blockchain transactions signed with the admin wallet.">
        <div className="stack">
          <WalletPanel />
          {tx.error && <Alert tone="danger">{tx.error}</Alert>}
          {tx.hash && <Alert tone="success">Transaction confirmed: <TxLink hash={tx.hash} /></Alert>}

          <div>
            <h3 style={{ marginBottom: 8 }}>Candidates</h3>
            {onchain.candidates.length ? (
              <ol className="list-plain">{onchain.candidates.map((c) => <li key={c.id}>{c.name}</li>)}</ol>
            ) : <p className="muted small">No candidates yet.</p>}
          </div>

          {status === "Setup" && (
            <>
              <form
                className="row"
                style={{ alignItems: "flex-end" }}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const name = candidateName.trim();
                  if (name && (await run("candidate", () => sendAndWait(() => wallet.contract().addCandidate(name))))) setCandidateName("");
                }}
              >
                <div style={{ flex: 1, minWidth: 220 }}>
                  <Field label="Add candidate" htmlFor="cand">
                    <input id="cand" className="input" value={candidateName} maxLength={100} onChange={(e) => setCandidateName(e.target.value)} placeholder="Full name" />
                  </Field>
                </div>
                <Button type="submit" disabled={!canTransact || !candidateName.trim()} loading={tx.busy === "candidate"}>Add candidate</Button>
              </form>
              <hr className="divider" />
              <div className="stack-sm">
                <h3>Open voting</h3>
                <p className="muted small">Opening voting closes registration permanently. Candidates and the voter list can't be changed afterwards.</p>
                {openBlockers.length > 0 && <Alert tone="warning"><ul>{openBlockers.map((b) => <li key={b}>{b}</li>)}</ul></Alert>}
                <div className="row" style={{ alignItems: "flex-end" }}>
                  <div style={{ width: 200 }}>
                    <Field label="Voting duration" htmlFor="duration">
                      <select id="duration" className="select" value={durationChoice} onChange={(e) => setDurationChoice(e.target.value)}>
                        {DURATION_PRESETS.map((p) => <option key={p.seconds} value={String(p.seconds)}>{p.label}</option>)}
                        <option value="custom">Custom…</option>
                      </select>
                    </Field>
                  </div>
                  {durationChoice === "custom" && (
                    <>
                      <div style={{ width: 110 }}>
                        <Field label="Amount" htmlFor="duration-amount">
                          <input id="duration-amount" className="input" type="number" min={1} value={customAmount} onChange={(e) => setCustomAmount(e.target.value)} />
                        </Field>
                      </div>
                      <div style={{ width: 130 }}>
                        <Field label="Unit" htmlFor="duration-unit">
                          <select id="duration-unit" className="select" value={customUnit} onChange={(e) => setCustomUnit(e.target.value as typeof customUnit)}>
                            <option value="60">minutes</option>
                            <option value="3600">hours</option>
                            <option value="86400">days</option>
                          </select>
                        </Field>
                      </div>
                    </>
                  )}
                  <Button
                    variant="primary"
                    disabled={!canTransact || onchain.candidates.length < 2 || voters === 0 || !durationValid}
                    loading={tx.busy === "open"}
                    onClick={() => window.confirm(`Open voting for ${describeDuration(durationSeconds)}? Registration will close and can't be reopened. Voting closes automatically when the time is up.`) && run("open", () => sendAndWait(() => wallet.contract().openVoting(BigInt(durationSeconds))))}
                  >
                    Open voting
                  </Button>
                </div>
                <p className="subtle">{durationValid ? `Voting will close automatically ${describeDuration(durationSeconds)} after it opens.` : "Choose a duration between 1 minute and 30 days."}</p>
              </div>
            </>
          )}

          {status === "Open" && (
            <div className="stack-sm">
              <h3>Voting is open</h3>
              <p>Closes automatically in <strong>{formatRemaining(onchain.votingEndsAt! * 1000 - now)}</strong> ({formatDateTime(endsAtIso)}).</p>
              <p className="muted small">You can close voting early. Closing is final: no further votes are accepted and the results become final.</p>
              <div>
                <Button
                  variant="danger"
                  disabled={!canTransact}
                  loading={tx.busy === "close"}
                  onClick={() => window.confirm("Close voting early, now? This cannot be undone.") && run("close", () => sendAndWait(() => wallet.contract().closeVoting()))}
                >
                  Close voting early
                </Button>
              </div>
            </div>
          )}

          {status === "Closed" && <Alert tone="info">Voting ended{endsAtIso ? ` on ${formatDateTime(endsAtIso)}` : ""}. <Link to="/results">View the final results</Link>.</Alert>}
        </div>
      </Card>
    </div>
  );
}
