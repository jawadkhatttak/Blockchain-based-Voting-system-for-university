// Public demo from this computer, with no hosting account and no card:
//   1. build the frontend so it calls the backend and relayer through /api and /relayer
//   2. start the backend and relayer (with their normal .env files)
//   3. serve the site with `vite preview`, which forwards /api and /relayer to them
//   4. open a free Cloudflare quick tunnel and print the public https address
// Usage (repo root): npm run demo:public      Stop: Ctrl+C
// Needs cloudflared: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const isWin = process.platform === "win32";
const npm = isWin ? "npm.cmd" : "npm";
const children = [];

function findCloudflared() {
  if (process.env.CLOUDFLARED) return process.env.CLOUDFLARED;
  const local = path.join(os.homedir(), ".local", "bin", isWin ? "cloudflared.exe" : "cloudflared");
  if (existsSync(local)) return local;
  const which = spawnSync(isWin ? "where" : "which", ["cloudflared"], { encoding: "utf8" });
  return which.status === 0 ? which.stdout.split(/\r?\n/)[0].trim() : null;
}

const portBusy = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(false));
  });

function stopAll() {
  for (const c of children) {
    if (c.exitCode !== null) continue;
    if (isWin) spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
    else c.kill("SIGTERM");
  }
}
process.on("SIGINT", () => { console.log("\nStopping…"); stopAll(); process.exit(0); });

/** Starts a process and prefixes its output, e.g. "[backend] listening on 4000". */
function start(name, cmd, args, opts = {}) {
  const c = spawn(cmd, args, { ...opts, shell: isWin && cmd === npm, stdio: ["ignore", "pipe", "pipe"] });
  children.push(c);
  const prefix = (chunk) => chunk.toString().split(/\r?\n/).filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`));
  if (!opts.quiet) { c.stdout.on("data", prefix); c.stderr.on("data", prefix); }
  c.on("exit", (code) => {
    if (shuttingDown) return;
    console.error(`\n${name} stopped (exit code ${code}). Stopping everything.`);
    shuttingDown = true; stopAll(); process.exit(1);
  });
  return c;
}
let shuttingDown = false;

async function waitFor(url, label, ms = 90_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { await fetch(url); return; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${label} did not start within ${ms / 1000} s`);
}

const cloudflared = findCloudflared();
if (!cloudflared) {
  console.error("cloudflared is not installed. Download it from https://github.com/cloudflare/cloudflared/releases (cloudflared-windows-amd64.exe), rename it to cloudflared.exe and put it in %USERPROFILE%\\.local\\bin.");
  process.exit(1);
}
const busy = [];
for (const port of [4000, 4001, 5173]) if (await portBusy(port)) busy.push(port);
if (busy.length) {
  console.error(`Ports already in use: ${busy.join(", ")}. Stop the backend, relayer and frontend you started yourself, then try again.`);
  process.exit(1);
}

console.log("Building the frontend for the public demo…");
// Process env beats frontend/.env.local in Vite, so only these two values change; the chain
// settings still come from .env.local.
const build = spawnSync(npm, ["run", "build", "-w", "@uni-voting/frontend"], {
  stdio: "inherit", shell: isWin,
  env: { ...process.env, VITE_BACKEND_URL: "/api", VITE_RELAYER_URL: "/relayer" }
});
if (build.status !== 0) process.exit(1);

// Requests arrive through cloudflared, then vite preview: two proxies on this machine. Trusting two
// hops lets the rate limits see each visitor's real address instead of 127.0.0.1 for everyone.
const serviceEnv = { ...process.env, TRUST_PROXY: "2" };
start("backend", npm, ["start"], { cwd: "backend", env: serviceEnv });
start("relayer", npm, ["start"], { cwd: "relayer", env: serviceEnv });
try {
  await waitFor("http://127.0.0.1:4000/health", "The backend");
  await waitFor("http://127.0.0.1:4001/health", "The relayer");
} catch (err) {
  console.error(err.message); shuttingDown = true; stopAll(); process.exit(1);
}
start("site", npm, ["run", "preview", "-w", "@uni-voting/frontend", "--", "--host", "127.0.0.1"], { quiet: true });
await waitFor("http://127.0.0.1:5173/", "The site");

console.log("Opening the Cloudflare tunnel…");
// The quick-tunnel address is requested here with Node instead of by cloudflared itself: on some
// networks cloudflared's own request times out even though the service answers normally.
async function requestQuickTunnel() {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch("https://api.trycloudflare.com/tunnel", {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "cloudflared/quick" },
        signal: AbortSignal.timeout(30_000)
      });
      const body = await res.json();
      if (res.ok && body?.result?.hostname) return body.result;
      console.log(`[tunnel] request failed (HTTP ${res.status}), retrying…`);
    } catch (err) {
      console.log(`[tunnel] request failed (${err.cause?.code ?? err.name}), retrying…`);
    }
  }
  throw new Error("Could not get a tunnel address from Cloudflare. Check the internet connection and try again.");
}
let quick;
try {
  quick = await requestQuickTunnel();
} catch (err) {
  console.error(err.message); shuttingDown = true; stopAll(); process.exit(1);
}
// The tunnel's credentials live only in a temporary file for as long as this script runs.
const credsDir = mkdtempSync(path.join(os.tmpdir(), "uni-voting-tunnel-"));
const credsFile = path.join(credsDir, "tunnel.json");
writeFileSync(credsFile, JSON.stringify({ AccountTag: quick.account_tag, TunnelSecret: quick.secret, TunnelID: quick.id }));
process.on("exit", () => { try { rmSync(credsDir, { recursive: true, force: true }); } catch {} });

const publicUrl = `https://${quick.hostname}`;
const tunnel = start("tunnel", cloudflared, ["tunnel", "--no-autoupdate", "--credentials-file", credsFile, "--url", "http://127.0.0.1:5173", "run", quick.id], { quiet: true });
let announced = false;
const onTunnelOutput = (chunk) => {
  for (const line of chunk.toString().split(/\r?\n/)) {
    if (!announced && /Registered tunnel connection/.test(line)) {
      announced = true;
      const bar = "=".repeat(64);
      console.log(
        `\n${bar}\n  Public demo address (works on any phone or network):\n\n    ${publicUrl}\n\n` +
          "  On this computer you can also use http://localhost:5173\n" +
          "  The address changes each time you run this. Stop with Ctrl+C.\n" +
          "  (A brand-new address can take up to a minute to start working.)\n" +
          `${bar}\n`
      );
    }
    if (/ ERR /.test(line)) console.log(`[tunnel] ${line}`);
  }
};
tunnel.stdout.on("data", onTunnelOutput);
tunnel.stderr.on("data", onTunnelOutput);
