import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isAddress, parseEther, parseUnits } from "ethers";
import { z } from "zod";

const int = (def: number) => z.coerce.number().int().min(0).default(def);

const envSchema = z
  .object({
    PORT: int(4001),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),

    RPC_URL: z.string().url(),
    RELAYER_PRIVATE_KEY: z.string().regex(/^(0x)?[0-9a-fA-F]{64}$/, "must be a 32-byte hex private key"),
    /** Either set the address directly or point at the contracts package's deployment file. */
    VOTING_CONTRACT_ADDRESS: z.string().optional(),
    DEPLOYMENT_FILE: z.string().optional(),
    /** Refuse to start if the RPC is on a different chain (11155111 = Sepolia). */
    EXPECTED_CHAIN_ID: z.coerce.bigint().optional(),

    STORE: z.enum(["mongo", "memory"]).default("mongo"),
    MONGODB_URI: z.string().optional(),
    MONGODB_DB: z.string().default("relayer"),

    CORS_ORIGINS: z.string().default("http://localhost:5173"),
    TRUST_PROXY: z.string().default("false"),
    RATE_LIMIT_POSTS_PER_MIN: int(10),
    RATE_LIMIT_READS_PER_MIN: int(120),
    RELAYER_MONITOR_TOKEN: z.string().optional().refine((v) => !v || v.length >= 32, "must be at least 32 characters"),

    MIN_DELAY_MS: int(2_000),
    MAX_DELAY_MS: int(20_000),
    CONFIRMATIONS: int(1),
    RECEIPT_TIMEOUT_MS: int(120_000),
    RECEIPT_POLL_MS: int(2_000),
    MAX_TRACK_ATTEMPTS: int(10),
    MAX_ATTEMPTS: int(5),
    RETRY_BASE_MS: int(5_000),
    MAX_GAS_LIMIT: int(1_000_000),
    MAX_FEE_GWEI: z.string().default("50"),
    MIN_BALANCE_ETH: z.string().default("0.02"),
    BALANCE_CHECK_INTERVAL_MS: int(60_000)
  })
  .refine((e) => e.STORE !== "mongo" || !!e.MONGODB_URI, { message: "MONGODB_URI is required when STORE=mongo", path: ["MONGODB_URI"] })
  .refine((e) => e.MAX_DELAY_MS >= e.MIN_DELAY_MS, { message: "MAX_DELAY_MS must be >= MIN_DELAY_MS", path: ["MAX_DELAY_MS"] });

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Only field names and messages: never echo the values (the private key is in here).
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid relayer configuration:\n${problems}`);
  }
  const e = parsed.data;

  let contractAddress = e.VOTING_CONTRACT_ADDRESS;
  if (!contractAddress && e.DEPLOYMENT_FILE) {
    const file = resolve(e.DEPLOYMENT_FILE);
    if (!existsSync(file)) throw new Error(`DEPLOYMENT_FILE not found: ${file}`);
    contractAddress = JSON.parse(readFileSync(file, "utf8")).anonymousVoting;
  }
  if (!contractAddress || !isAddress(contractAddress)) {
    throw new Error("Set VOTING_CONTRACT_ADDRESS (or DEPLOYMENT_FILE) to the AnonymousVoting address");
  }

  const trustProxy = e.TRUST_PROXY === "true" ? true : e.TRUST_PROXY === "false" ? false : Number(e.TRUST_PROXY);

  return {
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    rpcUrl: e.RPC_URL,
    privateKey: e.RELAYER_PRIVATE_KEY.startsWith("0x") ? e.RELAYER_PRIVATE_KEY : `0x${e.RELAYER_PRIVATE_KEY}`,
    contractAddress,
    expectedChainId: e.EXPECTED_CHAIN_ID ?? null,
    store: e.STORE,
    mongoUri: e.MONGODB_URI ?? null,
    mongoDb: e.MONGODB_DB,
    corsOrigins: e.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
    trustProxy: Number.isNaN(trustProxy) ? false : trustProxy,
    postsPerMinute: e.RATE_LIMIT_POSTS_PER_MIN,
    readsPerMinute: e.RATE_LIMIT_READS_PER_MIN,
    monitorToken: e.RELAYER_MONITOR_TOKEN || null,
    minBalanceWei: parseEther(e.MIN_BALANCE_ETH),
    balanceCheckIntervalMs: e.BALANCE_CHECK_INTERVAL_MS,
    receiptPollMs: Math.max(100, e.RECEIPT_POLL_MS),
    submitter: {
      minDelayMs: e.MIN_DELAY_MS,
      maxDelayMs: e.MAX_DELAY_MS,
      confirmations: e.CONFIRMATIONS,
      receiptTimeoutMs: e.RECEIPT_TIMEOUT_MS,
      maxTrackAttempts: e.MAX_TRACK_ATTEMPTS,
      maxAttempts: e.MAX_ATTEMPTS,
      retryBaseMs: e.RETRY_BASE_MS,
      maxGasLimit: BigInt(e.MAX_GAS_LIMIT),
      maxFeePerGasWei: e.MAX_FEE_GWEI === "0" ? null : parseUnits(e.MAX_FEE_GWEI, "gwei")
    }
  };
}
