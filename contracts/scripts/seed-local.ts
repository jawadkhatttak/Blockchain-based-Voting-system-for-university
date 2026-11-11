/**
 * Local development only: fills a freshly deployed election with demo data.
 *
 *   npx hardhat node                                         (terminal 1)
 *   npx hardhat run scripts/deploy.ts --network localhost    (terminal 2)
 *   npx hardhat run scripts/seed-local.ts --network localhost
 *
 * SEED_MODE=open  (default) candidates + 5 demo voters, then opens voting. Used by `npm run e2e`.
 * SEED_MODE=setup candidates only, election stays in Setup, so you can try the student
 *                 registration and admin batch flow through the UI.
 *
 * Demo voters use PUBLIC, deterministic secrets ("demo-voter-1" ... "demo-voter-5"), so this
 * script refuses to run on any chain other than the local Hardhat one.
 */
import { readFileSync } from "node:fs";
import { network } from "hardhat";
import { Identity } from "@semaphore-protocol/identity";

const DEMO_CANDIDATES = ["Alice Khan", "Bilal Ahmed", "Chen Wei"];
const DEMO_VOTER_SECRETS = [1, 2, 3, 4, 5].map((i) => `demo-voter-${i}`);
const mode = process.env.SEED_MODE ?? "open";
if (mode !== "open" && mode !== "setup") throw new Error(`SEED_MODE must be "open" or "setup", got "${mode}"`);

const { ethers, networkName } = await network.create();
const { chainId } = await ethers.provider.getNetwork();
if (chainId !== 31337n) throw new Error(`seed-local.ts only runs on the local Hardhat chain, not ${chainId}`);

const deployment = JSON.parse(readFileSync(`deployments/${networkName}.json`, "utf8"));
const voting = await ethers.getContractAt("AnonymousVoting", deployment.anonymousVoting);

for (const name of DEMO_CANDIDATES) await (await voting.addCandidate(name)).wait();
console.log(`Seeded ${deployment.anonymousVoting}`);
console.log(`  candidates: ${DEMO_CANDIDATES.join(", ")}`);

if (mode === "open") {
  const commitments = DEMO_VOTER_SECRETS.map((s) => new Identity(s).commitment);
  await (await voting.addVoters(commitments)).wait();
  await (await voting.openVoting(BigInt(process.env.SEED_VOTING_SECONDS ?? 24 * 60 * 60))).wait();
  console.log(`  voters:     ${DEMO_VOTER_SECRETS.length} demo identities (${DEMO_VOTER_SECRETS[0]} ...)`);
  console.log(`  status:     Open`);
} else {
  console.log(`  status:     Setup (register students through the UI, then add them from the admin page)`);
}
