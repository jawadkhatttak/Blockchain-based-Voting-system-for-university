import { AddressLink, Card, ElectionStatusBadge, ErrorAlert, Loading, PageHeader, Stat } from "../components/ui.tsx";
import { config } from "../config.ts";
import { useAsync } from "../hooks/useAsync.ts";
import { useNow } from "../hooks/useNow.ts";
import { effectiveStatus, formatRemaining } from "../lib/countdown.ts";
import { backend } from "../lib/api.ts";
import { formatDateTime, formatNumber, percent } from "../lib/format.ts";
import type { ElectionResponse } from "../lib/types.ts";

export function Results() {
  const election = useAsync(() => backend.get<ElectionResponse>("/api/election"), [], 15_000);
  const now = useNow();
  if (election.loading) return <Loading label="Reading results from the blockchain…" />;
  if (election.error || !election.data) return <ErrorAlert error={election.error} title="Couldn't load results" />;

  const { onchain } = election.data;
  const status = effectiveStatus(onchain.status, onchain.votingEndsAt, now);
  const endsAtIso = onchain.votingEndsAt ? new Date(onchain.votingEndsAt * 1000).toISOString() : null;
  const total = Number(onchain.totalVotes);
  const voters = Number(onchain.voterCount);
  const ranked = [...onchain.candidates].sort((a, b) => Number(b.votes) - Number(a.votes));
  const leader = total > 0 && ranked.length > 1 && ranked[0].votes !== ranked[1].votes ? ranked[0] : null;

  return (
    <div className="stack-lg">
      <PageHeader
        title="Results"
        description={
          status === "Closed" ? `Voting has ended${endsAtIso ? ` (${formatDateTime(endsAtIso)})` : ""}. These results are final.`
          : status === "Open" ? `Voting is in progress and closes in ${formatRemaining(onchain.votingEndsAt! * 1000 - now)}. Totals update as votes are confirmed.`
          : "Voting hasn't started yet."
        }
        actions={<ElectionStatusBadge status={status} />}
      />

      <div className="grid grid-3">
        <Stat label="Votes cast" value={formatNumber(total)} />
        <Stat label="Registered voters" value={formatNumber(voters)} />
        <Stat label="Turnout" value={percent(total, voters)} />
      </div>

      <Card title={onchain.name} description={status === "Closed" && leader ? `${leader.name} received the most votes.` : undefined}>
        {onchain.candidates.length === 0 ? (
          <p className="muted">No candidates yet.</p>
        ) : (
          <div>
            {ranked.map((c) => (
              <div className="bar-row" key={c.id}>
                <span>{c.name}</span>
                <div className="bar-track" aria-hidden><div className="bar-fill" style={{ width: total ? `${(Number(c.votes) / total) * 100}%` : 0 }} /></div>
                <span className="bar-value">{formatNumber(c.votes)} · {percent(Number(c.votes), total)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Verify these results" description="The totals above are read from the voting contract, not from a university database.">
        <dl className="kv">
          <dt>Network</dt><dd>{config.chainName} (chain {onchain.chainId})</dd>
          <dt>Voting contract</dt><dd><AddressLink address={onchain.contractAddress} /></dd>
          <dt>Semaphore contract</dt><dd><AddressLink address={onchain.semaphoreAddress} /></dd>
          <dt>Read at block</dt><dd>{onchain.blockNumber}</dd>
        </dl>
        <p className="subtle" style={{ marginTop: 12 }}>
          Anyone can call <code>getResults()</code> on the contract or replay its <code>VoteCast</code> events to check the count independently.
        </p>
      </Card>
    </div>
  );
}
