import { Identity } from "@semaphore-protocol/identity";

/**
 * The student's voting identity backup. The university never sees the private key: it is created
 * in the browser, saved by the student, and only the public commitment is sent to the backend.
 */
export const BACKUP_FORMAT = "uni-voting-identity";
export const BACKUP_VERSION = 1;

export interface IdentityBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  createdAt: string;
  election: { name: string; chainId: string; contract: string };
  commitment: string;
  /** Semaphore private key, base64 (Identity.export()). Anyone holding it can vote as this identity. */
  privateKey: string;
}

export function createBackup(identity: Identity, election: IdentityBackup["election"], now = new Date()): IdentityBackup {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: now.toISOString(),
    election,
    commitment: identity.commitment.toString(),
    privateKey: identity.export()
  };
}

export class BackupError extends Error {}

/**
 * Restores an identity from either the backup file's JSON text or a bare private key.
 * Verifies the stored commitment matches the key so a corrupted file is caught early.
 */
export function restoreIdentity(input: string): { identity: Identity; backup: IdentityBackup | null } {
  const text = input.trim();
  if (!text) throw new BackupError("Paste your private key or choose your backup file.");

  if (text.startsWith("{")) {
    let parsed: Partial<IdentityBackup>;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new BackupError("This file is not a valid backup (it isn't readable JSON).");
    }
    if (parsed.format !== BACKUP_FORMAT || typeof parsed.privateKey !== "string") {
      throw new BackupError("This file is not a University E-Voting identity backup.");
    }
    if (parsed.version !== BACKUP_VERSION) throw new BackupError(`Unsupported backup version ${String(parsed.version)}.`);
    const identity = importKey(parsed.privateKey);
    if (parsed.commitment && parsed.commitment !== identity.commitment.toString()) {
      throw new BackupError("The backup file is damaged: its key does not match its commitment.");
    }
    return { identity, backup: parsed as IdentityBackup };
  }

  return { identity: importKey(text), backup: null };
}

function importKey(key: string): Identity {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(key)) throw new BackupError("That doesn't look like a private key.");
  try {
    return Identity.import(key);
  } catch {
    throw new BackupError("That private key could not be read.");
  }
}

export function backupFileName(backup: IdentityBackup): string {
  return `voting-identity-${backup.commitment.slice(0, 8)}.json`;
}

/** Triggers a download of the backup in the browser. */
export function downloadBackup(backup: IdentityBackup): void {
  const blob = new Blob([JSON.stringify(backup, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = backupFileName(backup);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
