import { Link } from "react-router";
import { Card, ElectionStatusBadge, ErrorAlert, Loading } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { useNow } from "../hooks/useNow.ts";
import { effectiveStatus, formatRemaining } from "../lib/countdown.ts";
import { backend } from "../lib/api.ts";
import { formatDateTime, formatNumber } from "../lib/format.ts";
import type { ElectionResponse } from "../lib/types.ts";

export function Home() {
  const election = useAsync(() => backend.get<ElectionResponse>("/api/election"), [], 30_000);
  const now = useNow();
  const onchain = election.data?.onchain;
  const status = onchain ? effectiveStatus(onchain.status, onchain.votingEndsAt, now) : null;
  const endsAtIso = onchain?.votingEndsAt ? new Date(onchain.votingEndsAt * 1000).toISOString() : null;

  return (
    <div className="stack-lg">
      {election.loading ? (
        <Loading label="Loading election…" />
      ) : election.error ? (
        <ErrorAlert error={election.error} title="Couldn't load the election" />
      ) : election.data && (
        <Card>
          <div className="row-between">
            <div className="stack-sm">
              <div className="row"><ElectionStatusBadge status={status!} /></div>
              <h1>{election.data.onchain.name}</h1>
              {election.data.info.description && <p className="muted" style={{ maxWidth: "70ch" }}>{election.data.info.description}</p>}
              {status === "Open" && endsAtIso && (
                <p>Voting closes in <strong>{formatRemaining(onchain!.votingEndsAt! * 1000 - now)}</strong>. <Link to="/vote">Cast your vote</Link></p>
              )}
              {status === "Closed" && <p>Voting has ended. <Link to="/results">See the final results</Link></p>}
            </div>
            <dl className="kv">
              <dt>Candidates</dt><dd>{election.data.onchain.candidates.length}</dd>
              <dt>Registered voters</dt><dd>{formatNumber(election.data.onchain.voterCount)}</dd>
              {election.data.info.registrationDeadline && (<><dt>Registration closes</dt><dd>{formatDateTime(election.data.info.registrationDeadline)}</dd></>)}
              {status === "Setup" && election.data.info.votingStartsAt && (<><dt>Voting opens</dt><dd>{formatDateTime(election.data.info.votingStartsAt)}</dd></>)}
              {endsAtIso && (<><dt>{status === "Closed" ? "Voting ended" : "Voting closes"}</dt><dd>{formatDateTime(endsAtIso)}</dd></>)}
            </dl>
          </div>
        </Card>
      )}

      <div className="grid grid-3">
        <Link to="/student" className="card card-link">
          <div className="card-body stack-sm">
            <span className="subtle">Step 1</span>
            <h2>Register to vote</h2>
            <p className="muted small">Sign in with your university account and create your private voting identity.</p>
          </div>
        </Link>
        <Link to="/vote" className="card card-link">
          <div className="card-body stack-sm">
            <span className="subtle">Step 2</span>
            <h2>Cast your vote</h2>
            <p className="muted small">Use your identity backup to vote anonymously. No sign-in, wallet or cryptocurrency needed.</p>
          </div>
        </Link>
        <Link to="/results" className="card card-link">
          <div className="card-body stack-sm">
            <span className="subtle">Step 3</span>
            <h2>Check the results</h2>
            <p className="muted small">Vote totals are read directly from the public blockchain and can be independently verified.</p>
          </div>
        </Link>
      </div>

      <Card title="How your privacy is protected">
        <ul className="list-plain muted">
          <li>Your voting identity is created on your device. The university never sees its secret key — only a public fingerprint (the commitment).</li>
          <li>When you vote, you prove with a zero-knowledge proof that you are <em>one of</em> the registered students, without revealing which one.</li>
          <li>A one-time code (nullifier) in each proof stops anyone from voting twice, without identifying the voter.</li>
          <li>The vote is submitted by a relayer that pays the transaction fee and never learns who you are.</li>
          <li>Candidate choices and totals are public on the blockchain, so anyone can verify the count. Ballots are anonymous, not secret-encrypted.</li>
        </ul>
      </Card>
    </div>
  );
}
