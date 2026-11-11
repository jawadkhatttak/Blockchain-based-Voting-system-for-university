/**
 * Deletes all vote jobs, e.g. after deploying a new contract, so the admin Transactions page
 * starts empty.
 *
 *   npm run reset:jobs -w @uni-voting/relayer -- --confirm
 */
import { existsSync } from "node:fs";
import { MongoClient } from "mongodb";

if (!process.env.SKIP_DOTENV && existsSync(".env")) process.loadEnvFile(".env");
const uri = process.env.MONGODB_URI;
const dbName = process.env.MONGODB_DB ?? "relayer";
if (!uri) throw new Error("MONGODB_URI is not set");

if (!process.argv.includes("--confirm")) {
  console.log(`This deletes every vote job in database "${dbName}". Run again with --confirm to proceed.`);
  process.exit(1);
}

const client = new MongoClient(uri);
await client.connect();
try {
  const { deletedCount } = await client.db(dbName).collection("vote_jobs").deleteMany({});
  console.log(`Deleted ${deletedCount} vote job(s) from "${dbName}".`);
} finally {
  await client.close();
}
