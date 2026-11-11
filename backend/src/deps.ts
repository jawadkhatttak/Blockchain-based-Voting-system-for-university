import type { TokenService } from "./auth/tokens.ts";
import type { ElectionReader } from "./chain.ts";
import type { Collections } from "./db.ts";
import type { Logger } from "./logger.ts";
import type { RelayerMonitor } from "./relayerMonitor.ts";
import type { UniversityProvider } from "./university/provider.ts";

export interface Deps {
  cols: Collections;
  university: UniversityProvider;
  chain: ElectionReader;
  tokens: TokenService;
  log: Logger;
  /** null when RELAYER_MONITOR_TOKEN isn't configured. */
  relayer: RelayerMonitor | null;
}

export function isDuplicateKey(err: unknown, field?: string): boolean {
  const e = err as { code?: number; keyPattern?: Record<string, unknown> };
  return e?.code === 11000 && (!field || !!e.keyPattern?.[field]);
}
