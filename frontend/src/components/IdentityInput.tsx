import { useId, useState } from "react";
import type { Identity } from "@semaphore-protocol/identity";
import { restoreIdentity, type IdentityBackup } from "../lib/identityBackup.ts";
import { Alert, Button, Field } from "./ui.tsx";

/** Lets the student load their identity from the backup file or by pasting the private key. */
export function IdentityInput({ onLoaded, submitLabel = "Load identity" }: {
  onLoaded: (identity: Identity, backup: IdentityBackup | null) => void;
  submitLabel?: string;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load(value: string) {
    try {
      const { identity, backup } = restoreIdentity(value);
      setError(null);
      onLoaded(identity, backup);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="stack">
      <Field label="Backup file" htmlFor={`${id}-file`} hint="The .json file you saved when you registered.">
        <input
          id={`${id}-file`}
          className="input"
          type="file"
          accept="application/json,.json"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setFileName(file.name);
            if (file.size > 10_000) return setError("That file is too large to be a backup.");
            load(await file.text());
          }}
        />
      </Field>
      <div className="row subtle"><hr className="divider" style={{ flex: 1 }} />or<hr className="divider" style={{ flex: 1 }} /></div>
      <Field label="Private key" htmlFor={`${id}-key`} hint="Paste the private key you copied when you registered.">
        <textarea id={`${id}-key`} className="textarea mono" rows={2} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} />
      </Field>
      {error && <Alert tone="danger">{fileName ? `${fileName}: ` : ""}{error}</Alert>}
      <div><Button onClick={() => load(text)} disabled={!text.trim()}>{submitLabel}</Button></div>
    </div>
  );
}
