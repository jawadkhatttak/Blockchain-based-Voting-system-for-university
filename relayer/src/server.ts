import { existsSync } from "node:fs";
import { formatEther } from "ethers";
import { createApp, type HealthState } from "./app.ts";
import { EthersChainClient } from "./chain.ts";
import { loadConfig } from "./config.ts";
import { createLogger, describeError } from "./logger.ts";
import { MemoryJobStore } from "./store/memory.ts";
import { MongoJobStore } from "./store/mongo.ts";
import type { JobStore } from "./store/types.ts";
import { Submitter } from "./submitter.ts";

// Automated tests set SKIP_DOTENV so they can never pick up real credentials.
if (!process.env.SKIP_DOTENV && existsSync(".env")) process.loadEnvFile(".env");

const config = loadConfig();
const log = createLogger(config.logLevel);

const chain = new EthersChainClient(config.rpcUrl, config.privateKey, config.contractAddress);
chain.pollIntervalMs = config.receiptPollMs;

const chainId = await chain.getChainId();
if (config.expectedChainId !== null && chainId !== config.expectedChainId) {
  throw new Error(`RPC is on chain ${chainId}, expected ${config.expectedChainId}`);
}

let store: JobStore;
if (config.store === "mongo") {
  store = await MongoJobStore.connect(config.mongoUri!, config.mongoDb);
} else {
  log.warn("using in-memory job store: jobs are lost on restart (development only)");
  store = new MemoryJobStore();
}

const health: HealthState = {
  acceptingVotes: false,
  rpcReachable: false,
  fundsLow: false,
  chainId: chainId.toString(),
  lastCheckedAt: null
};

/** When voting ends (ms), refreshed with the health check. 0 on-chain means "not open yet". */
let votingEndsAtMs: number | null = null;

async function checkHealth() {
  try {
    const endsAt = Number(await chain.getVotingEndsAt());
    votingEndsAtMs = endsAt > 0 ? endsAt * 1000 : null;
  } catch (err) {
    log.warn("could not read voting end time", { reason: describeError(err) });
  }
  try {
    const balance = await chain.getBalance();
    health.rpcReachable = true;
    health.fundsLow = balance < config.minBalanceWei;
    if (health.fundsLow) log.warn("relayer balance below minimum", { balanceEth: formatEther(balance) });
  } catch (err) {
    health.rpcReachable = false;
    log.warn("health check failed", { reason: describeError(err) });
  }
  health.acceptingVotes = health.rpcReachable && !health.fundsLow;
  health.lastCheckedAt = new Date().toISOString();
}

await checkHealth();
const healthTimer = setInterval(checkHealth, config.balanceCheckIntervalMs);

const submitter = new Submitter(chain, store, log, config.submitter, () => votingEndsAtMs);
await submitter.recover();

const app = createApp({
  chain,
  store,
  submitter,
  health: () => ({ ...health }),
  log,
  corsOrigins: config.corsOrigins,
  trustProxy: config.trustProxy,
  postsPerMinute: config.postsPerMinute,
  readsPerMinute: config.readsPerMinute,
  monitorToken: config.monitorToken
});

const server = app.listen(config.port, () => {
  log.info("relayer listening", {
    port: config.port,
    chainId: chainId.toString(),
    contract: config.contractAddress,
    relayer: chain.relayerAddress,
    store: config.store
  });
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info("shutting down", { signal });
  clearInterval(healthTimer);
  submitter.stop(); // unfinished jobs stay queued/submitted in the store and resume on restart
  server.close();
  await store.close();
  chain.destroy();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
