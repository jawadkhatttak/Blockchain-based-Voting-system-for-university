import type { ElectionStatus } from "./types.ts";

/** The vote page stops accepting new votes this long before the deadline, so a proof generated
 *  near the end can't be refused on-chain after the student has already submitted it. */
export const VOTE_CUTOFF_MS = 30_000;

/** Bounds enforced by the contract (MIN_VOTING_DURATION / MAX_VOTING_DURATION). */
export const MIN_DURATION_SECONDS = 60;
export const MAX_DURATION_SECONDS = 30 * 24 * 60 * 60;

export const DURATION_PRESETS = [
  { label: "10 minutes", seconds: 10 * 60 },
  { label: "1 hour", seconds: 60 * 60 },
  { label: "24 hours", seconds: 24 * 60 * 60 }
] as const;

/**
 * The contract reports Closed once its deadline passes, but the backend caches chain reads for a
 * few seconds. Using the end time locally makes every page flip to "ended" exactly on time.
 */
export function effectiveStatus(status: ElectionStatus, endsAt: number | null, nowMs: number): ElectionStatus {
  return status === "Open" && endsAt !== null && endsAt * 1000 <= nowMs ? "Closed" : status;
}

/** Whether the vote page should still let a student start a new vote. */
export function acceptingVotes(status: ElectionStatus, endsAt: number | null, nowMs: number): boolean {
  return effectiveStatus(status, endsAt, nowMs) === "Open" && (endsAt === null || endsAt * 1000 - nowMs > VOTE_CUTOFF_MS);
}

/** "2d 3h 05m", "1h 05m 09s", "4m 03s", "12s". */
export function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d) return `${d}d ${h}h ${pad(m)}m`;
  if (h) return `${h}h ${pad(m)}m ${pad(s)}s`;
  if (m) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

/** "10 minutes", "1 hour", "1 day 2 hours" — for describing a chosen duration. */
export function describeDuration(seconds: number): string {
  const parts: string[] = [];
  const add = (n: number, unit: string) => n && parts.push(`${n} ${unit}${n === 1 ? "" : "s"}`);
  add(Math.floor(seconds / 86_400), "day");
  add(Math.floor((seconds % 86_400) / 3600), "hour");
  add(Math.floor((seconds % 3600) / 60), "minute");
  add(seconds % 60, "second");
  return parts.join(" ") || "0 seconds";
}
