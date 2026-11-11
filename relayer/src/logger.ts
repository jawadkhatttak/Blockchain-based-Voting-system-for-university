/**
 * Minimal JSON-lines logger.
 *
 * Data minimisation rule for the relayer: never log IP addresses, request bodies, proofs,
 * private keys or anything a student typed. Job ids, tx hashes and error codes are fine,
 * because they are either random or already public on-chain.
 */
export type LogLevel = "debug" | "info" | "warn" | "error" | "silent";
export type Fields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  debug(msg: string, fields?: Fields): void;
  info(msg: string, fields?: Fields): void;
  warn(msg: string, fields?: Fields): void;
  error(msg: string, fields?: Fields): void;
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export function createLogger(minLevel: LogLevel = "info"): Logger {
  const write = (level: Exclude<LogLevel, "silent">, msg: string, fields?: Fields) => {
    if (ORDER[level] < ORDER[minLevel]) return;
    const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
    (level === "error" || level === "warn" ? process.stderr : process.stdout).write(line + "\n");
  };
  return {
    debug: (m, f) => write("debug", m, f),
    info: (m, f) => write("info", m, f),
    warn: (m, f) => write("warn", m, f),
    error: (m, f) => write("error", m, f)
  };
}

/** Short, safe description of an unknown error (no stack, no payloads). */
export function describeError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; shortMessage?: unknown; message?: unknown };
    const text = typeof e.shortMessage === "string" ? e.shortMessage : typeof e.message === "string" ? e.message : "";
    const code = typeof e.code === "string" ? `${e.code}: ` : "";
    return (code + text).slice(0, 200);
  }
  return String(err).slice(0, 200);
}
