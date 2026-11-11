import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import type { Identity } from "@semaphore-protocol/identity";
import { useAuth } from "../auth/AuthContext.tsx";
import { IdentityInput } from "../components/IdentityInput.tsx";
import { Alert, Button, Card, ElectionStatusBadge, ErrorAlert, Hash, Loading, PageHeader, TxLink } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { useNow } from "../hooks/useNow.ts";
import { acceptingVotes, effectiveStatus, formatRemaining } from "../lib/countdown.ts";
import { formatDateTime } from "../lib/format.ts";
import { ApiError, backend, errorMessage, relayerApi } from "../lib/api.ts";
import type { IdentityBackup } from "../lib/identityBackup.ts";
import type { ElectionResponse, GroupResponse, VoteJob } from "../lib/types.ts";
import { RELAYER_ERROR_TEXT, buildGroup, generateVoteProof, isMember } from "../lib/vote.ts";

type Phase =
  | { name: "identity" }
  | { name: "choose" }
  | { name: "confirm" }
  | { name: "working"; stage: "proving" | "submitting" | "waiting"; job?: VoteJob }
  | { name: "done"; job: VoteJob }
  | { name: "failed"; message: string; job?: VoteJob };

/**
 * Anonymous voting. Deliberately uses NO student session: election data and the voter group are
 * fetched without a token, the proof is generated locally, and the relayer gets only the proof.
 */
export function Vote() {
  const { student, signOutStudent } = useAuth();
  const data = useAsync(async () => {
    const [election, group] = await Promise.all([
      backend.get<ElectionResponse>("/api/election"),
      backend.get<GroupResponse>("/api/election/group")
    ]);
    return { election, group };
  }, []);

  const [identity, setIdentity] = useState<Identity | null>(null);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [backupWarning, setBackupWarning] = useState<string | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: "identity" });
  const now = useNow();
  const cancelled = useRef(false);
  useEffect(() => {
    // Reset on mount too: React StrictMode mounts, unmounts and remounts every component in dev.
    cancelled.current = false;
    return () => {
      cancelled.current = true;
    };
  }, []);

  if (data.loading) return <Loading label="Loading election…" />;
  if (data.error || !data.data) return <ErrorAlert error={data.error} title="Couldn't load the election" />;
  const { election, group: groupData } = data.data;
  const { onchain, info } = election;
  const status = effectiveStatus(onchain.status, onchain.votingEndsAt, now);
  const remaining = onchain.votingEndsAt !== null ? onchain.votingEndsAt * 1000 - now : null;
  const canStartVote = acceptingVotes(onchain.status, onchain.votingEndsAt, now);
  // Once a vote is underway, keep showing its progress even if the deadline passes meanwhile.
  const inFlight = phase.name === "working" || phase.name === "done" || phase.name === "failed";

  function onIdentity(id: Identity, backup: IdentityBackup | null) {
    setBackupWarning(
      backup && backup.election.contract.toLowerCase() !== onchain.contractAddress.toLowerCase()
        ? `This backup was created for "${backup.election.name}", which may be a different election.`
        : null
    );
    try {
      const group = buildGroup(groupData);
      if (!isMember(group, id)) {
        setIdentityError("This identity isn't on the voter list for this election. If you registered recently, it may not have been added yet.");
        return;
      }
    } catch (err) {
      setIdentityError(errorMessage(err));
      return;
    }
    setIdentityError(null);
    setIdentity(id);
    setPhase({ name: "choose" });
  }

  async function castVote() {
    if (!identity || choice === null) return;
    if (!acceptingVotes(onchain.status, onchain.votingEndsAt, Date.now())) {
      return setPhase({ name: "failed", message: "Voting is closing, so new votes are no longer accepted." });
    }
    try {
      setPhase({ name: "working", stage: "proving" });
      const proof = await generateVoteProof(identity, buildGroup(groupData), choice, onchain.scope);

      setPhase({ name: "working", stage: "submitting" });
      let job: VoteJob;
      try {
        job = await relayerApi.post<VoteJob>("/api/votes", { proof });
      } catch (err) {
        if (err instanceof ApiError && RELAYER_ERROR_TEXT[err.code]) return setPhase({ name: "failed", message: RELAYER_ERROR_TEXT[err.code] });
        throw err;
      }
      // Same identity already has a confirmed vote: this new choice was NOT recorded.
      if (job.existing && job.status === "confirmed") {
        setIdentity(null);
        return setPhase({ name: "failed", message: RELAYER_ERROR_TEXT.ALREADY_VOTED + " Your earlier vote stands and can't be changed.", job });
      }

      const deadline = Date.now() + 5 * 60_000;
      while (!cancelled.current) {
        if (job.status === "confirmed") {
          setIdentity(null); // forget the secret once the vote is in
          return setPhase({ name: "done", job });
        }
        if (job.status === "failed") return setPhase({ name: "failed", message: RELAYER_ERROR_TEXT[job.error ?? ""] ?? "The vote could not be recorded.", job });
        if (Date.now() > deadline) return setPhase({ name: "failed", message: "Your vote was accepted but isn't confirmed yet. Submit again later to check its status — it will not be counted twice.", job });
        setPhase({ name: "working", stage: "waiting", job });
        await new Promise((r) => setTimeout(r, 2000));
        try {
          job = await relayerApi.get<VoteJob>(`/api/votes/${job.id}`);
        } catch {
          // The vote is already accepted, so a failed status check says nothing about it.
          // Keep checking until the deadline above.
        }
      }
    } catch (err) {
      setPhase({ name: "failed", message: errorMessage(err) });
    }
  }

  const candidate = choice !== null ? onchain.candidates[choice] : null;

  return (
    <div className="narrow">
      <PageHeader
        title="Cast your vote"
        description="Your vote is anonymous: you prove you're a registered student without revealing which one."
        actions={<ElectionStatusBadge status={status} />}
      />

      {status !== "Open" && !inFlight ? (
        <Alert tone={status === "Closed" ? "info" : "warning"} title={status === "Closed" ? "Voting has ended" : "Voting hasn't opened yet"}>
          {status === "Closed" ? <>See the <Link to="/results">final results</Link>.</> : "Come back when voting opens. Make sure you have your identity backup ready."}
        </Alert>
      ) : (
        <div className="stack">
          {remaining !== null && !inFlight && (
            canStartVote ? (
              <Alert tone="info">
                Voting closes in <strong>{formatRemaining(remaining)}</strong> ({formatDateTime(new Date(onchain.votingEndsAt! * 1000).toISOString())}).
              </Alert>
            ) : (
              <Alert tone="warning" title="Voting is closing">
                New votes are no longer accepted. Voting ends in {formatRemaining(remaining)}.
              </Alert>
            )
          )}
          {student && phase.name !== "done" && (
            <Alert tone="info" title="You're signed in to the student portal">
              <div className="row-between">
                <span>Voting doesn't use your sign-in. For the strongest privacy, sign out before voting.</span>
                <Button size="sm" onClick={signOutStudent}>Sign out</Button>
              </div>
            </Alert>
          )}

          {phase.name === "identity" && (
            <Card title="1. Unlock your voting identity" description="Your backup stays on this device. It is never uploaded.">
              <div className="stack">
                {identityError && <Alert tone="danger">{identityError}</Alert>}
                <IdentityInput onLoaded={onIdentity} submitLabel="Unlock" />
              </div>
            </Card>
          )}

          {phase.name === "choose" && (
            <Card
              title={`2. Choose a candidate — ${onchain.name}`}
              footer={
                <div className="row-between">
                  <Button variant="ghost" onClick={() => { setIdentity(null); setPhase({ name: "identity" }); }}>Use a different identity</Button>
                  <Button variant="primary" disabled={choice === null || !canStartVote} onClick={() => setPhase({ name: "confirm" })}>Review vote</Button>
                </div>
              }
            >
              <div className="stack">
                {backupWarning && <Alert tone="warning">{backupWarning}</Alert>}
                <div className="stack-sm" role="radiogroup" aria-label="Candidates">
                  {onchain.candidates.map((c) => (
                    <label key={c.id} className={`choice ${choice === c.id ? "selected" : ""}`}>
                      <input type="radio" name="candidate" checked={choice === c.id} onChange={() => setChoice(c.id)} />
                      <div className="choice-body">
                        <div className="choice-title">{c.name}</div>
                        {info.candidateProfiles[String(c.id)]?.bio && <div className="choice-desc">{info.candidateProfiles[String(c.id)].bio}</div>}
                      </div>
                    </label>
                  ))}
                </div>
              </div>
            </Card>
          )}

          {phase.name === "confirm" && candidate && (
            <Card
              title="3. Confirm your vote"
              footer={
                <div className="row-between">
                  <Button variant="ghost" onClick={() => setPhase({ name: "choose" })}>Change</Button>
                  <Button variant="primary" disabled={!canStartVote} onClick={castVote}>Cast vote</Button>
                </div>
              }
            >
              <div className="stack">
                <p>You are voting for <strong>{candidate.name}</strong>.</p>
                <Alert tone="warning">A vote can't be changed or withdrawn after it is cast.</Alert>
                <p className="subtle">Your device will now generate a zero-knowledge proof. This can take up to a minute on slower devices.</p>
              </div>
            </Card>
          )}

          {phase.name === "working" && (
            <Card title="Submitting your vote">
              <ol className="list-plain stack-sm">
                <StageItem label="Generating zero-knowledge proof on your device" state={phase.stage === "proving" ? "active" : "done"} />
                <StageItem label="Sending to the relayer" state={phase.stage === "proving" ? "todo" : phase.stage === "submitting" ? "active" : "done"} />
                <StageItem label="Waiting for blockchain confirmation" state={phase.stage === "waiting" ? "active" : "todo"} />
              </ol>
              {phase.job?.txHash && <p className="subtle" style={{ marginTop: 12 }}>Transaction: <TxLink hash={phase.job.txHash} /></p>}
              <p className="subtle" style={{ marginTop: 12 }}>Please keep this page open.</p>
            </Card>
          )}

          {phase.name === "done" && (
            <Card title="Your vote has been recorded">
              <div className="stack">
                <Alert tone="success" title="Vote confirmed on the blockchain">Thank you for voting. Your identity was not revealed.</Alert>
                <dl className="kv">
                  {phase.job.txHash && (<><dt>Transaction</dt><dd><TxLink hash={phase.job.txHash} /></dd></>)}
                  {phase.job.blockNumber !== null && (<><dt>Block</dt><dd>{phase.job.blockNumber}</dd></>)}
                </dl>
                <div><Link className="btn" to="/results">View results</Link></div>
              </div>
            </Card>
          )}

          {phase.name === "failed" && (
            <Card title="Your vote was not recorded">
              <div className="stack">
                <Alert tone="danger">{phase.message}</Alert>
                {phase.job?.txHash && <p className="subtle">Transaction: <Hash value={phase.job.txHash} /></p>}
                <div className="row">
                  {identity && <Button onClick={() => setPhase({ name: "confirm" })}>Try again</Button>}
                  <Link className="btn btn-ghost" to="/results">View results</Link>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function StageItem({ label, state }: { label: string; state: "todo" | "active" | "done" }) {
  return (
    <li className="row" style={{ listStyle: "none", marginLeft: -18, color: state === "todo" ? "var(--text-subtle)" : undefined }}>
      {state === "active" ? <span className="spinner" aria-hidden /> : <span aria-hidden style={{ width: 16, textAlign: "center" }}>{state === "done" ? "✓" : "○"}</span>}
      {label}
    </li>
  );
}
