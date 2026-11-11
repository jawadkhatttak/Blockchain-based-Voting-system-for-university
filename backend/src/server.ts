import { existsSync } from "node:fs";
import { createApp } from "./app.ts";
import { TokenService } from "./auth/tokens.ts";
import { EthersElectionReader } from "./chain.ts";
import { loadConfig } from "./config.ts";
import { collections, connect, ensureDeployment, ensureIndexes, groupScanStore } from "./db.ts";
import { createLogger, describeError } from "./logger.ts";
import { HttpRelayerMonitor } from "./relayerMonitor.ts";
import { MockUniversityProvider } from "./university/mock.ts";

// Automated tests set SKIP_DOTENV so they can never pick up real credentials.
if (!process.env.SKIP_DOTENV && existsSync(".env")) process.loadEnvFile(".env");

const config = loadConfig();
const log = createLogger(config.logLevel);

const client = await connect(config.mongoUri);
const cols = collections(client.db(config.mongoDb));
await ensureIndexes(cols);
await ensureDeployment(cols, config.chain.contractAddress);

const university = new MockUniversityProvider(client.db(config.mockUniversityDb));
log.warn("using the MOCK university provider (demonstration accounts)");

const chain = new EthersElectionReader({
  ...config.chain,
  store: groupScanStore(cols.groupScan, config.chain.contractAddress),
  onError: (err) => log.warn("voter group sync problem", { reason: describeError(err) })
});
const snapshot = await chain.snapshot();
if (config.chain.expectedChainId !== null && BigInt(snapshot.chainId) !== config.chain.expectedChainId) {
  throw new Error(`RPC is on chain ${snapshot.chainId}, expected ${config.chain.expectedChainId}`);
}
const stopGroupSync = chain.startGroupSync(config.groupSyncMs);

const relayer = config.relayerMonitorToken ? new HttpRelayerMonitor(config.relayerUrl, config.relayerMonitorToken) : null;
if (!relayer) log.warn("RELAYER_MONITOR_TOKEN is not set: the admin Transactions page will be unavailable");

const tokens = new TokenService(config.jwtSecret, config.sessionMinutes);
const app = createApp(
  { cols, university, chain, tokens, log, relayer },
  { corsOrigins: config.corsOrigins, trustProxy: config.trustProxy, requestsPerMinute: config.requestsPerMinute, login: config.login }
);

const server = app.listen(config.port, () => {
  log.info("backend listening", { port: config.port, chainId: snapshot.chainId, contract: snapshot.contractAddress, election: snapshot.name, status: snapshot.status });
});

async function shutdown(signal: string) {
  log.info("shutting down", { signal });
  stopGroupSync();
  server.close();
  chain.destroy();
  await client.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
