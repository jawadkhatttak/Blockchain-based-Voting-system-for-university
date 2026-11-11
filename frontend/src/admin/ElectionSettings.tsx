import { useEffect, useState, type FormEvent } from "react";
import { Alert, Button, Card, ErrorAlert, Field, Loading, PageHeader } from "../components/ui.tsx";
import { backend, errorMessage } from "../lib/api.ts";
import { fromLocalInput, toLocalInput } from "../lib/format.ts";
import type { ElectionInfo } from "../lib/types.ts";
import { useAdmin } from "./AdminContext.tsx";

/** Off-chain election details shown to students. The election name and candidates are on-chain. */
export function ElectionSettings() {
  const { token, election } = useAdmin();
  const [form, setForm] = useState<{ description: string; registrationDeadline: string; votingStartsAt: string; bios: Record<string, string> } | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  useEffect(() => {
    if (!election.data || form) return;
    const i = election.data.info;
    setForm({
      description: i.description,
      registrationDeadline: toLocalInput(i.registrationDeadline),
      votingStartsAt: toLocalInput(i.votingStartsAt),
      bios: Object.fromEntries(Object.entries(i.candidateProfiles).map(([k, v]) => [k, v.bio]))
    });
  }, [election.data, form]);

  if (election.loading) return <Loading />;
  if (election.error || !election.data) return <ErrorAlert error={election.error} />;
  if (!form) return <Loading />;
  const candidates = election.data.onchain.candidates;
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setNotice(null);
    try {
      await backend.put<ElectionInfo>("/api/admin/election-info", {
        description: form.description,
        registrationDeadline: fromLocalInput(form.registrationDeadline),
        votingStartsAt: fromLocalInput(form.votingStartsAt),
        candidateProfiles: Object.fromEntries(candidates.map((c) => [String(c.id), { bio: form.bios[String(c.id)] ?? "" }]))
      }, token);
      setNotice({ tone: "success", text: "Election details saved." });
      election.reload();
    } catch (err) {
      setNotice({ tone: "danger", text: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="stack-lg" onSubmit={save}>
      <PageHeader
        title="Election details"
        description="Information shown to students. These dates are announcements only: you open voting, and choose how long it lasts, on the Overview page. The contract then closes it automatically."
        actions={<Button type="submit" variant="primary" loading={saving}>Save changes</Button>}
      />
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}

      <Card title="General">
        <div className="stack">
          <Field label="Election name" hint="Set on-chain when the contract was deployed.">
            <input className="input" value={election.data.onchain.name} disabled />
          </Field>
          <Field label="Description" htmlFor="desc">
            <textarea id="desc" className="textarea" maxLength={5000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Card title="Schedule">
        <div className="grid grid-2">
          <Field label="Registration closes" htmlFor="reg"><input id="reg" type="datetime-local" className="input" value={form.registrationDeadline} onChange={(e) => set({ registrationDeadline: e.target.value })} /></Field>
          <Field label="Voting opens (planned)" htmlFor="vs"><input id="vs" type="datetime-local" className="input" value={form.votingStartsAt} onChange={(e) => set({ votingStartsAt: e.target.value })} /></Field>
        </div>
      </Card>

      <Card title="Candidate profiles" description="Short descriptions shown on the voting page.">
        {candidates.length === 0 ? <p className="muted">Add candidates from the Overview page first.</p> : (
          <div className="stack">
            {candidates.map((c) => (
              <Field key={c.id} label={c.name} htmlFor={`bio-${c.id}`}>
                <textarea id={`bio-${c.id}`} className="textarea" rows={3} maxLength={2000} value={form.bios[String(c.id)] ?? ""} onChange={(e) => set({ bios: { ...form.bios, [String(c.id)]: e.target.value } })} />
              </Field>
            ))}
          </div>
        )}
      </Card>
    </form>
  );
}
