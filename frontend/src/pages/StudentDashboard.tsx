import { Link } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { Alert, Card, ElectionStatusBadge, ErrorAlert, Hash, Loading, PageHeader, RegistrationBadge } from "../components/ui.tsx";
import { useAsync } from "../hooks/useAsync.ts";
import { backend } from "../lib/api.ts";
import { formatDateTime } from "../lib/format.ts";
import type { MeResponse } from "../lib/types.ts";

export function StudentDashboard() {
  const { student } = useAuth();
  const me = useAsync(() => backend.get<MeResponse>("/api/student/me", student!.token), [student?.token]);

  if (me.loading) return <Loading />;
  if (me.error || !me.data) return <ErrorAlert error={me.error} title="Couldn't load your registration" />;
  const { student: s, registration: reg, electionStatus, canRegister } = me.data;

  return (
    <div className="stack-lg">
      <PageHeader title={`Welcome, ${s.name}`} description={`${s.universityId} · ${s.program}`} />

      <div className="grid grid-2">
        <Card title="Eligibility">
          {s.blocked ? (
            <Alert tone="danger" title="Registration blocked">An administrator has blocked voting registration for your account. Contact the election office.</Alert>
          ) : s.eligible ? (
            <Alert tone="success" title="You are eligible to vote">The university records show you as an active student.</Alert>
          ) : (
            <Alert tone="warning" title="Not eligible">The university records don't show you as an active student, so you can't register for this election.</Alert>
          )}
        </Card>

        <Card title="Election" actions={electionStatus && <ElectionStatusBadge status={electionStatus} />}>
          <p className="muted small">
            {electionStatus === "Setup" && "Registration is open. Register before voting starts — registration closes when voting opens."}
            {electionStatus === "Open" && "Voting is open. Registration is closed."}
            {electionStatus === "Closed" && "The election has ended. Results are final."}
            {!electionStatus && "The election status couldn't be read right now."}
          </p>
        </Card>
      </div>

      <Card
        title="Your voter registration"
        actions={reg && <RegistrationBadge status={reg.status} />}
        footer={
          <div className="row">
            {canRegister && (
              <Link className="btn btn-primary" to="/student/register">{reg ? "Replace my voting identity" : "Create my voting identity"}</Link>
            )}
            {reg?.status === "onchain" && electionStatus === "Open" && <Link className="btn btn-primary" to="/vote">Go to the voting page</Link>}
            <Link className="btn" to="/results">View results</Link>
          </div>
        }
      >
        {!reg ? (
          <p className="muted">You haven't registered yet.{canRegister ? " Create your voting identity to register." : ""}</p>
        ) : (
          <div className="stack">
            <p className="muted">{STATUS_TEXT[reg.status]}</p>
            {reg.status === "rejected" && reg.rejectionReason && <Alert tone="danger" title="Reason">{reg.rejectionReason}</Alert>}
            <dl className="kv">
              <dt>Commitment</dt><dd><Hash value={reg.commitment} head={10} tail={8} /></dd>
              <dt>Submitted</dt><dd>{formatDateTime(reg.submittedAt)}</dd>
              {reg.onchainAt && (<><dt>Added on-chain</dt><dd>{formatDateTime(reg.onchainAt)}</dd></>)}
            </dl>
          </div>
        )}
      </Card>

      {reg?.status === "onchain" && (
        <Alert tone="info" title="When you vote">
          The voting page does not use this sign-in. For the strongest privacy, sign out first and vote from the{" "}
          <Link to="/vote">voting page</Link> using your identity backup file.
        </Alert>
      )}
    </div>
  );
}

const STATUS_TEXT = {
  submitted: "Your voting identity was received and is waiting for an administrator to review it. You can still replace it until it's approved.",
  approved: "Your registration was approved and will be added to the voter list on the blockchain shortly. It can no longer be changed.",
  rejected: "Your registration was rejected. You can submit a new voting identity while registration is open.",
  onchain: "You are on the eligible voter list on the blockchain. Keep your identity backup safe — you'll need it to vote."
} as const;
