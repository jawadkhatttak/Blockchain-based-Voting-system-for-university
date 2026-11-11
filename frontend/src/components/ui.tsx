import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { explorerAddress, explorerTx } from "../config.ts";
import { errorMessage } from "../lib/api.ts";
import { shortHash } from "../lib/format.ts";
import type { ElectionStatus, RegistrationStatus } from "../lib/types.ts";

type Variant = "primary" | "secondary" | "danger" | "ghost";
type Size = "sm" | "md" | "lg";

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  block = false,
  className = "",
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; loading?: boolean; block?: boolean }) {
  const cls = ["btn", variant !== "secondary" && `btn-${variant}`, size !== "md" && `btn-${size}`, block && "btn-block", className].filter(Boolean).join(" ");
  return (
    <button className={cls} disabled={disabled || loading} {...rest}>
      {loading && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ title, description, actions, footer, children, className = "" }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; footer?: ReactNode; children?: ReactNode; className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-header">
          <div>
            {title && <h2>{title}</h2>}
            {description && <p>{description}</p>}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {children !== undefined && <div className="card-body">{children}</div>}
      {footer && <div className="card-footer">{footer}</div>}
    </section>
  );
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Alert({ tone = "info", title, children }: { tone?: "info" | "success" | "warning" | "danger"; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={`alert alert-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      {title && <div className="alert-title">{title}</div>}
      {children}
    </div>
  );
}

export function ErrorAlert({ error, title = "Something went wrong" }: { error: unknown; title?: string }) {
  if (!error) return null;
  return <Alert tone="danger" title={title}>{errorMessage(error)}</Alert>;
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "info" | "success" | "warning" | "danger"; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

const ELECTION_TONE: Record<ElectionStatus, "neutral" | "success" | "info"> = { Setup: "info", Open: "success", Closed: "neutral" };
const ELECTION_LABEL: Record<ElectionStatus, string> = { Setup: "Registration", Open: "Voting open", Closed: "Closed" };
export function ElectionStatusBadge({ status }: { status: ElectionStatus }) {
  return <Badge tone={ELECTION_TONE[status]}>{ELECTION_LABEL[status]}</Badge>;
}

const REG_TONE: Record<RegistrationStatus, "neutral" | "success" | "warning" | "danger" | "info"> = {
  submitted: "warning", approved: "info", rejected: "danger", onchain: "success"
};
const REG_LABEL: Record<RegistrationStatus, string> = { submitted: "Awaiting review", approved: "Approved", rejected: "Rejected", onchain: "Registered on-chain" };
export function RegistrationBadge({ status }: { status: RegistrationStatus }) {
  return <Badge tone={REG_TONE[status]}>{REG_LABEL[status]}</Badge>;
}

export function Field({ label, hint, error, htmlFor, children }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <div className="error-text">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="card stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <div className="loading-block"><span className="spinner" aria-hidden />{label}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Hash({ value, head = 8, tail = 6 }: { value: string; head?: number; tail?: number }) {
  return <span className="mono" title={value}>{shortHash(value, head, tail)}</span>;
}

export function TxLink({ hash }: { hash: string }) {
  const href = explorerTx(hash);
  return href ? <a href={href} target="_blank" rel="noreferrer"><Hash value={hash} /></a> : <Hash value={hash} />;
}

export function AddressLink({ address }: { address: string }) {
  const href = explorerAddress(address);
  return href ? <a href={href} target="_blank" rel="noreferrer"><Hash value={address} /></a> : <Hash value={address} />;
}

export function CopyButton({ text, label = "Copy", onCopied }: { text: string; label?: string; onCopied?: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          onCopied?.();
          setTimeout(() => setCopied(false), 1500);
        } catch {}
      }}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}
