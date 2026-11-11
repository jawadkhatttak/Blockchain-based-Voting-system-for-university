// Full local end-to-end run:
//   1. start a Hardhat node   2. deploy AnonymousVoting   3. seed demo candidates/voters
//   4. backend chain-reader + server test   5. relayer e2e test (starts the real relayer)
//   6. build the frontend and drive it in a headless browser   7. stop the node
// Usage (repo root): npm run e2e
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";

// Keep tests isolated from real settings: no backend/relayer .env, and a local-chain UI build
// even when frontend/.env.local points at Sepolia (process env beats .env files in Vite).
Object.assign(process.env, {
  SKIP_DOTENV: "1",
  VITE_BACKEND_URL: "http://localhost:4000",
  VITE_RELAYER_URL: "http://localhost:4001",
  VITE_CHAIN_ID: "31337",
  VITE_CHAIN_NAME: "Hardhat Local"
});

const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";

function run(args, cwd) {
  return new Promise((resolve, reject) => {
    const p = spawn(npm, args, { cwd, stdio: "inherit", shell: isWin });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`npm ${args.join(" ")} exited with ${code}`))));
  });
}

async function rpcUp() {
  try {
    const res = await fetch("http://127.0.0.1:8545", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })
    });
    return res.ok;
  } catch {
    return false;
  }
}

const portBusy = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(false));
  });

// 8545 chain · 4911/4912 relayer/backend e2e · 4000/4001/5173/5174 browser test
const busy = [];
for (const port of [8545, 4911, 4912, 4000, 4001, 5173, 5174]) if (await portBusy(port)) busy.push(port);
if (busy.length) {
  console.error(`Ports already in use: ${busy.join(", ")}. Stop whatever is using them (the e2e run needs a fresh chain and free ports).`);
  process.exit(1);
}

const node = spawn(npm, ["run", "node"], { cwd: "contracts", stdio: "ignore", shell: isWin });
const stopNode = () => {
  if (node.exitCode !== null) return;
  // Synchronous so the whole process tree is gone before this script exits.
  if (isWin) spawnSync("taskkill", ["/pid", String(node.pid), "/T", "/F"], { stdio: "ignore" });
  else node.kill("SIGTERM");
};
process.on("SIGINT", () => { stopNode(); process.exit(130); });

let exitCode = 0;
try {
  const end = Date.now() + 60_000;
  while (!(await rpcUp())) {
    if (Date.now() > end || node.exitCode !== null) throw new Error("Hardhat node did not start");
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log("Hardhat node is up");
  await run(["run", "deploy:localhost"], "contracts");
  await run(["run", "seed:localhost"], "contracts");
  await run(["run", "test:e2e"], "backend"); // reads the seeded group before any votes
  await run(["run", "test:e2e"], "relayer"); // votes with demo voters 1–3
  await run(["run", "build"], "frontend"); // default env targets localhost:4000/4001, chain 31337
  await run(["run", "test:e2e"], "frontend"); // real UI in headless Edge/Chrome, votes with demo voters 4–5
} catch (err) {
  console.error(err.message);
  exitCode = 1;
} finally {
  stopNode();
}
process.exit(exitCode);
