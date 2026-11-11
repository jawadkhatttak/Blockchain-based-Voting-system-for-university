// Starts a fresh election: deploys a new AnonymousVoting contract and clears the old election's
// data. Student records (the cached university data) and admin accounts are kept.
//
//   npm run new-election -- --name "Student Council Election 2026"
//
// Options:
//   --name "<text>"        election name stored on-chain (required; can't be changed later)
//   --network <name>       sepolia (default) or localhost
//   --keep-jobs            keep the relayer's old vote jobs (they're cleared by default)
//   --yes                  don't ask for confirmation
//
// Stop the backend and relayer before running it. See docs/NEW-ELECTION.md.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import { createInterface } from "node:readline/promises";

const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const flag = (name) => process.argv.includes(`--${name}`);

/** --name takes every word up to the next option, so it works with or without quotes. */
function nameArg() {
  const i = process.argv.indexOf("--name");
  if (i === -1) return undefined;
  const words = [];
  for (const w of process.argv.slice(i + 1)) {
    if (w.startsWith("--")) break;
    words.push(w);
  }
  return words.join(" ").replace(/^"(.*)"$/, "$1");
}

const name = nameArg()?.trim();
const network = arg("network") ?? "sepolia";
if (!name) {
  console.error('Usage: npm run new-election -- --name "Student Council Election 2026" [--network sepolia|localhost] [--keep-jobs] [--yes]');
  process.exit(1);
}
if (!["sepolia", "localhost"].includes(network)) {
  console.error(`--network must be "sepolia" or "localhost", not "${network}"`);
  process.exit(1);
}

const deploymentPath = `contracts/deployments/${network}.json`;
const readDeployment = () => (existsSync(deploymentPath) ? JSON.parse(readFileSync(deploymentPath, "utf8")) : null);

const run = (args, cwd = ".", env = {}) =>
  new Promise((resolve, reject) => {
    const p = spawn(npm, args, { cwd, stdio: "inherit", shell: isWin, env: { ...process.env, ...env } });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`"npm ${args.join(" ")}" failed (exit code ${code})`))));
  });

const portInUse = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(false));
  });

/** Warns when a service's .env pins a contract address that would override the new deployment. */
function checkEnv(file) {
  if (process.env.SKIP_DOTENV || !existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  const pinned = text.match(/^VOTING_CONTRACT_ADDRESS=\s*(0x[0-9a-fA-F]{40})/m);
  if (pinned) console.warn(`  ! ${file} sets VOTING_CONTRACT_ADDRESS. Remove it so the new deployment file is used.`);
  const dep = text.match(/^DEPLOYMENT_FILE=(.*)$/m)?.[1]?.trim();
  if (dep && !dep.endsWith(`${network}.json`)) console.warn(`  ! ${file} has DEPLOYMENT_FILE=${dep}, not the ${network} deployment.`);
}

const previous = readDeployment();

console.log("\nStart a new election");
console.log("--------------------");
console.log(`Network:        ${network}`);
console.log(`Election name:  ${name}`);
console.log(`Old contract:   ${previous?.anonymousVoting ?? "(none)"}`);
console.log("\nThis will:");
console.log("  1. Deploy a new voting contract. On Sepolia this costs about 0.007 Sepolia ETH and asks for");
console.log("     your Hardhat keystore password.");
console.log("  2. Delete the old election's registrations, batches and election details from the backend");
console.log(`     database${flag("keep-jobs") ? "" : ", and the relayer's vote jobs"}.`);
console.log("  3. Keep student records and admin accounts. Students must register again.");
console.log("The old contract stays on the blockchain, but nothing will use it any more.\n");

if (await portInUse(4000) || await portInUse(4001)) {
  console.error("The backend (port 4000) or relayer (port 4001) is still running. Stop both first, then run this again.");
  process.exit(1);
}

checkEnv("backend/.env");
checkEnv("relayer/.env");

if (!flag("yes")) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question('Type "yes" to continue: ')).trim().toLowerCase();
  rl.close();
  if (answer !== "yes") {
    console.log("Cancelled. Nothing was changed.");
    process.exit(0);
  }
}

try {
  console.log("\n[1/3] Deploying the new contract…");
  await run(["run", `deploy:${network}`, "-w", "@uni-voting/contracts"], ".", { ELECTION_NAME: name });
  const deployed = readDeployment();
  if (!deployed || deployed.anonymousVoting === previous?.anonymousVoting) throw new Error("No new deployment was recorded.");
  const address = deployed.anonymousVoting;

  // Point the reset at the new contract explicitly, whatever the .env files say.
  const target = { DEPLOYMENT_FILE: `../${deploymentPath}`, VOTING_CONTRACT_ADDRESS: address };

  console.log("\n[2/3] Clearing the old election data in the backend database…");
  await run(["run", "reset:election", "-w", "@uni-voting/backend", "--", "--confirm"], ".", target);

  if (flag("keep-jobs")) {
    console.log("\n[3/3] Keeping the relayer's vote jobs (--keep-jobs).");
  } else {
    console.log("\n[3/3] Clearing the relayer's vote jobs…");
    await run(["run", "reset:jobs", "-w", "@uni-voting/relayer", "--", "--confirm"]);
  }

  console.log(`\nDone. New election "${name}" at ${address}`);
  console.log("\nNext steps (details in docs/NEW-ELECTION.md):");
  console.log("  1. Start the backend and relayer again, and refresh the website.");
  console.log("  2. Admin > Overview: connect MetaMask (the deployer account) and add the candidates.");
  console.log("  3. Students sign in and create their voting identities.");
  console.log("  4. Admin > Registrations: approve them. Admin > Voter list: prepare a batch and submit it.");
  console.log("  5. Admin > Overview: choose a duration and open voting.");
} catch (err) {
  console.error(`\nStopped: ${err.message}`);
  console.error("Fix the problem and run the command again. If the contract was already deployed, the");
  console.error("remaining steps can be run by hand (see docs/NEW-ELECTION.md, 'If something fails').");
  process.exit(1);
}
