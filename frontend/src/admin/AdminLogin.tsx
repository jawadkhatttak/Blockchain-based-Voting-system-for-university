import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { Button, Card, ErrorAlert, Field } from "../components/ui.tsx";
import { backend } from "../lib/api.ts";
import type { LoginResponse } from "../lib/types.ts";

export function AdminLogin() {
  const { admin, signInAdmin } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? "/admin";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (admin) return <Navigate to={from} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await backend.post<LoginResponse<{ username: string }>>("/api/auth/admin/login", { username, password });
      signInAdmin(r.token, r.expiresIn, r.admin!.username);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="narrow" style={{ maxWidth: 440 }}>
      <Card title="Administrator sign in" description="For election office staff only.">
        <form className="stack" onSubmit={submit}>
          <ErrorAlert error={error} title="Sign in failed" />
          <Field label="Username" htmlFor="admin-user">
            <input id="admin-user" className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
          </Field>
          <Field label="Password" htmlFor="admin-pw">
            <input id="admin-pw" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button variant="primary" type="submit" loading={busy} block>Sign in</Button>
        </form>
      </Card>
    </div>
  );
}
