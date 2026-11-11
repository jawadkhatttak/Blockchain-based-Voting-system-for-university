import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isAddress } from "ethers";
import { z } from "zod";

const int = (def: number) => z.coerce.number().int().min(0).default(def);

const envSchema = z.object({
  PORT: int(4000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),

  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().default("voting_app"),
  /** Separate database that simulates the university's student system (demo only). */
  MOCK_UNIVERSITY_DB: z.string().default("mock_university"),

  JWT_SECRET: z.string().min(32, "must be at least 32 characters (use a long random string)"),
  STUDENT_SESSION_MINUTES: int(30),
  ADMIN_SESSION_MINUTES: int(60),

  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  TRUST_PROXY: z.string().default("false"),
  RATE_LIMIT_PER_MIN: int(300),
  LOGIN_LIMIT_PER_IP_15MIN: int(30),
  LOGIN_LIMIT_PER_ACCOUNT_15MIN: int(10),

  RPC_URL: z.string().url(),
  VOTING_CONTRACT_ADDRESS: z.string().optional(),
  DEPLOYMENT_FILE: z.string().optional(),
  START_BLOCK: z.coerce.number().int().min(0).optional(),
  EXPECTED_CHAIN_ID: z.coerce.bigint().optional(),
  CHAIN_CACHE_MS: int(5_000),
  LOG_CHUNK_SIZE: z.coerce.number().int().min(1).default(2_000),
  GROUP_SYNC_MS: z.coerce.number().int().min(1_000).default(60_000),

  RELAYER_URL: z.string().url().default("http://localhost:4001"),
  RELAYER_MONITOR_TOKEN: z.string().optional().refine((v) => !v || v.length >= 32, "must be at least 32 characters")
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid backend configuration:\n${problems}`);
  }
  const e = parsed.data;

  let contractAddress = e.VOTING_CONTRACT_ADDRESS;
  let startBlock = e.START_BLOCK;
  if (e.DEPLOYMENT_FILE) {
    const file = resolve(e.DEPLOYMENT_FILE);
    if (!existsSync(file)) throw new Error(`DEPLOYMENT_FILE not found: ${file}`);
    const d = JSON.parse(readFileSync(file, "utf8"));
    contractAddress ??= d.anonymousVoting;
    startBlock ??= d.deployBlock;
  }
  if (!contractAddress || !isAddress(contractAddress)) {
    throw new Error("Set VOTING_CONTRACT_ADDRESS (or DEPLOYMENT_FILE) to the AnonymousVoting address");
  }
  const trustProxy = e.TRUST_PROXY === "true" ? true : e.TRUST_PROXY === "false" ? false : Number(e.TRUST_PROXY);

  return {
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    mongoUri: e.MONGODB_URI,
    mongoDb: e.MONGODB_DB,
    mockUniversityDb: e.MOCK_UNIVERSITY_DB,
    jwtSecret: e.JWT_SECRET,
    sessionMinutes: { student: e.STUDENT_SESSION_MINUTES, admin: e.ADMIN_SESSION_MINUTES },
    corsOrigins: e.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
    trustProxy: Number.isNaN(trustProxy) ? false : trustProxy,
    requestsPerMinute: e.RATE_LIMIT_PER_MIN,
    login: { perIpPer15Min: e.LOGIN_LIMIT_PER_IP_15MIN, perAccountPer15Min: e.LOGIN_LIMIT_PER_ACCOUNT_15MIN },
    chain: {
      rpcUrl: e.RPC_URL,
      contractAddress,
      startBlock: startBlock ?? 0,
      expectedChainId: e.EXPECTED_CHAIN_ID ?? null,
      cacheMs: e.CHAIN_CACHE_MS,
      logChunkSize: e.LOG_CHUNK_SIZE
    },
    groupSyncMs: e.GROUP_SYNC_MS,
    relayerUrl: e.RELAYER_URL.replace(/\/+$/, ""),
    relayerMonitorToken: e.RELAYER_MONITOR_TOKEN || null
  };
}
