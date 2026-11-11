import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { Alert, Button, Card, ErrorAlert, Field } from "../components/ui.tsx";
import { backend } from "../lib/api.ts";
import type { LoginResponse, StudentProfile } from "../lib/types.ts";

export function StudentLogin() {
  const { student, signInStudent } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? "/student";
  const [universityId, setUniversityId] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (student) return <Navigate to={from} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await backend.post<LoginResponse<StudentProfile>>("/api/auth/student/login", { universityId, password });
      signInStudent(r.token, r.expiresIn, r.student!);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow" style={{ maxWidth: 440 }}>
      <Card title="Student sign in" description="Use the same university ID and password as your student portal.">
        <form className="stack" onSubmit={submit}>
          <ErrorAlert error={error} title="Sign in failed" />
          <Field label="University ID" htmlFor="uid">
            <input id="uid" className="input" autoComplete="username" value={universityId} onChange={(e) => setUniversityId(e.target.value)} placeholder="e.g. BCS-2022-001" required />
          </Field>
          <Field label="Password" htmlFor="pw">
            <input id="pw" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button variant="primary" type="submit" loading={busy} block>Sign in</Button>
        </form>
      </Card>
      <div style={{ marginTop: 16 }}>
        <Alert tone="info">
          Signing in is only needed to <strong>register</strong>. Voting itself doesn't use your university account.
        </Alert>
      </div>
    </div>
  );
}
