import { useState } from "react";
import { Link } from "react-router";
import { Identity } from "@semaphore-protocol/identity";
import { useAuth } from "../auth/AuthContext.tsx";
import { IdentityInput } from "../components/IdentityInput.tsx";
import { Alert, Button, Card, CopyButton, ErrorAlert, Hash, Loading, PageHeader } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { backend } from "../lib/api.ts";
import { createBackup, downloadBackup, type IdentityBackup } from "../lib/identityBackup.ts";
import type { ElectionResponse, MeResponse, Registration } from "../lib/types.ts";

const STEPS = ["No-recovery policy", "Create & back up", "Verify backup", "Submit"];

export function Register() {
  const { student } = useAuth();
  const token = student!.token;
  const data = useAsync(async () => {
    const [me, election] = await Promise.all([
      backend.get<MeResponse>("/api/student/me", token),
      backend.get<ElectionResponse>("/api/election")
    ]);
    return { me, election };
  }, [token]);

  const [step, setStep] = useState(0);
  const [accepted, setAccepted] = useState(false);
  const [backup, setBackup] = useState<IdentityBackup | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirmedSaved, setConfirmedSaved] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [done, setDone] = useState<Registration | null>(null);

  if (data.loading) return <Loading />;
  if (data.error || !data.data) return <ErrorAlert error={data.error} />;
  const { me, election } = data.data;

  if (!me.canRegister && !done) {
    return (
      <div className="narrow stack">
        <PageHeader title="Create your voting identity" />
        <Alert tone="warning" title="Registration isn't available">
          {me.student.blocked ? "Your registration has been blocked by an administrator."
            : !me.student.eligible ? "You are not eligible to vote in this election."
            : me.electionStatus !== "Setup" ? "Registration is closed because voting has started or the election has ended."
            : "Your registration has already been approved and can't be changed."}
        </Alert>
        <div><Link className="btn" to="/student">Back to my registration</Link></div>
      </div>
    );
  }

  function create() {
    const identity = new Identity();
    setBackup(createBackup(identity, { name: election.onchain.name, chainId: election.onchain.chainId, contract: election.onchain.contractAddress }));
    setSaved(false);
    setConfirmedSaved(false);
    setRevealKey(false);
  }

  async function submit() {
    if (!backup) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const reg = await backend.post<Registration>("/api/student/registration", { commitment: backup.commitment, acceptNoRecoveryPolicy: true }, token);
      setDone(reg);
      setBackup(null); // drop the secret from memory
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="narrow stack">
        <PageHeader title="Registration submitted" />
        <Alert tone="success" title="Your voting identity was submitted">
          An administrator will review it and add it to the voter list on the blockchain. You'll see the status on your registration page.
        </Alert>
        <Card>
          <dl className="kv">
            <dt>Commitment</dt><dd><Hash value={done.commitment} head={10} tail={8} /></dd>
            <dt>Status</dt><dd>Awaiting review</dd>
          </dl>
        </Card>
        <Alert tone="warning">Keep your backup file safe. You will need it to vote, and it cannot be recovered.</Alert>
        <div><Link className="btn btn-primary" to="/student">Back to my registration</Link></div>
      </div>
    );
  }

  return (
    <div className="narrow">
      <PageHeader
        title="Create your voting identity"
        description="Your identity is created here in your browser. Only its public commitment is sent to the university."
      />
      <ol className="steps" aria-label="Progress" style={{ listStyle: "none", padding: 0 }}>
        {STEPS.map((s, i) => <li key={s} className={`step ${i === step ? "current" : i < step ? "done" : ""}`}>{s}</li>)}
      </ol>

      {me.registration && step === 0 && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning" title="You already submitted an identity">Creating a new one replaces it. The old backup will no longer work.</Alert>
        </div>
      )}

      {step === 0 && (
        <Card
          title="Before you start"
          footer={<Button variant="primary" disabled={!accepted} onClick={() => setStep(1)}>Continue</Button>}
        >
          <div className="stack">
            <p>Your voting identity works like a key that only you hold:</p>
            <ul className="list-plain">
              <li>You must save a backup of it. <strong>You need the backup to vote.</strong></li>
              <li>The university does not keep a copy and <strong>cannot recover it</strong>. If you lose it, you cannot vote in this election.</li>
              <li>Anyone who gets your backup can vote in your place. Don't share it.</li>
              <li>It is separate from your university password. Changing your password doesn't affect it.</li>
            </ul>
            <label className="check">
              <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
              <span>I understand that my voting identity cannot be recovered and that I am responsible for keeping its backup safe.</span>
            </label>
          </div>
        </Card>
      )}

      {step === 1 && (
        <Card
          title="Create and back up your identity"
          footer={
            <div className="row-between">
              <Button variant="ghost" onClick={() => setStep(0)}>Back</Button>
              <Button variant="primary" disabled={!backup || !saved || !confirmedSaved} onClick={() => { setVerifyError(null); setStep(2); }}>Continue</Button>
            </div>
          }
        >
          {!backup ? (
            <div className="stack">
              <p className="muted">Click below to create a new random identity on this device.</p>
              <div><Button variant="primary" onClick={create}>Create identity</Button></div>
            </div>
          ) : (
            <div className="stack">
              <dl className="kv">
                <dt>Public commitment</dt><dd><Hash value={backup.commitment} head={12} tail={10} /></dd>
              </dl>
              <div className="stack-sm">
                <span className="label">Private key</span>
                <div className="secret-box">{revealKey ? backup.privateKey : "•".repeat(44)}</div>
                <div className="row">
                  <Button size="sm" onClick={() => setRevealKey((v) => !v)}>{revealKey ? "Hide" : "Show"}</Button>
                  <CopyButton text={backup.privateKey} label="Copy key" onCopied={() => setSaved(true)} />
                </div>
              </div>
              <div className="row">
                <Button variant="primary" onClick={() => { downloadBackup(backup); setSaved(true); }}>Download backup file</Button>
                <span className="subtle">Save it somewhere safe, such as a password manager or a USB drive.</span>
              </div>
              <label className="check">
                <input type="checkbox" checked={confirmedSaved} disabled={!saved} onChange={(e) => setConfirmedSaved(e.target.checked)} />
                <span>I have saved my backup in a safe place.</span>
              </label>
            </div>
          )}
        </Card>
      )}

      {step === 2 && backup && (
        <Card
          title="Verify your backup"
          description="Load the backup you just saved to confirm it works."
          footer={<Button variant="ghost" onClick={() => setStep(1)}>Back</Button>}
        >
          <div className="stack">
            {verifyError && <Alert tone="danger">{verifyError}</Alert>}
            <IdentityInput
              submitLabel="Verify"
              onLoaded={(identity) => {
                if (identity.commitment.toString() !== backup.commitment) {
                  setVerifyError("That backup belongs to a different identity. Use the one you just created.");
                  return;
                }
                setVerifyError(null);
                setStep(3);
              }}
            />
          </div>
        </Card>
      )}

      {step === 3 && backup && (
        <Card
          title="Submit your registration"
          footer={
            <div className="row-between">
              <Button variant="ghost" onClick={() => setStep(2)} disabled={submitting}>Back</Button>
              <Button variant="primary" onClick={submit} loading={submitting}>Submit registration</Button>
            </div>
          }
        >
          <div className="stack">
            <Alert tone="success" title="Backup verified">Your backup matches your new identity.</Alert>
            <p className="muted">Only this public commitment will be sent to the university:</p>
            <div className="secret-box">{backup.commitment}</div>
            <ErrorAlert error={submitError} title="Registration failed" />
          </div>
        </Card>
      )}
    </div>
  );
}
