/**
 * Clears election data after deploying a new contract.
 *
 *   npm run reset:election -w @uni-voting/backend -- --confirm
 *
 * Deletes registrations, batches, election details and the voter-group scan, then binds the
 * database to the contract in DEPLOYMENT_FILE / VOTING_CONTRACT_ADDRESS.
 * Keeps student records and admin accounts. Students must register again for the new contract.
 */
import { existsSync } from "node:fs";
import { loadConfig } from "../src/config.ts";
import { collections, connect, resetElectionData } from "../src/db.ts";

if (!process.env.SKIP_DOTENV && existsSync(".env")) process.loadEnvFile(".env");
const config = loadConfig();

if (!process.argv.includes("--confirm")) {
  console.log(`This deletes all registrations, batches and election details in database "${config.mongoDb}"`);
  console.log(`and binds it to contract ${config.chain.contractAddress}. Student records and admin accounts are kept.`);
  console.log("Run again with --confirm to proceed.");
  process.exit(1);
}

const client = await connect(config.mongoUri);
try {
  const removed = await resetElectionData(collections(client.db(config.mongoDb)), config.chain.contractAddress);
  console.log(`Election data cleared for contract ${config.chain.contractAddress}:`, removed);
} finally {
  await client.close();
}
