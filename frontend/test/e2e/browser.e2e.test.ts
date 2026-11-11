/**
 * Browser end-to-end test: real UI (vite preview of the production build) in headless Edge/Chrome,
 * real backend + relayer processes, local Hardhat chain seeded by contracts/scripts/seed-local.ts.
 *
 * Run via `npm run e2e` at the repo root (after the relayer e2e, which uses demo voters 1–3).
 * Ports 4000 (backend), 4001 (relayer) and 5173 (UI) must be free.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { MongoMemoryServer } from "mongodb-memory-server";
import { chromium, type Browser, type Page } from "playwright-core";
import { Identity } from "@semaphore-protocol/identity";

const root = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const DEPLOYMENT = root("contracts/deployments/localhost.json");
const UI = "http://localhost:5173";
/** Vite dev server: React StrictMode's double mounting only happens here, not in the production build. */
const DEV_UI = "http://localhost:5174";
const CORS_ORIGINS = `${UI},${DEV_UI}`;
const RELAYER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"; // Hardhat dev account #1

const children: ChildProcess[] = [];
let mongod: MongoMemoryServer;
let browser: Browser;

function start(cwd: string, args: string[], env: NodeJS.ProcessEnv) {
  const p = spawn(process.execPath, args, { cwd, env: { ...process.env, SKIP_DOTENV: "1", ...env }, stdio: ["ignore", "ignore", "pipe"] });
  p.stderr!.on("data", (d) => {
    const line = String(d);
    if (!/in-memory job store|MOCK university/.test(line)) process.stderr.write(`[${args[0]}] ${line}`);
  });
  children.push(p);
  return p;
}

function run(cwd: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<void>((resolve, reject) => {
    const p = spawn(process.execPath, args, { cwd, env: { ...process.env, SKIP_DOTENV: "1", ...env }, stdio: "ignore" });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${args.join(" ")} exited ${code}`))));
  });
}

async function waitFor(url: string, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} did not come up`);
}

function findBrowser(): { channel?: string; executablePath?: string } {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  ];
  const found = candidates.find((c) => existsSync(c));
  if (process.env.BROWSER_PATH) return { executablePath: process.env.BROWSER_PATH };
  if (found) return { executablePath: found };
  throw new Error("No Chrome/Edge found. Set BROWSER_PATH to a Chromium-based browser.");
}

function backupFile(secret: string) {
  const d = JSON.parse(readFileSync(DEPLOYMENT, "utf8"));
  const id = new Identity(secret);
  return {
    name: "voting-identity.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      format: "uni-voting-identity", version: 1, createdAt: new Date().toISOString(),
      election: { name: "University Student Election", chainId: "31337", contract: d.anonymousVoting },
      commitment: id.commitment.toString(), privateKey: id.export()
    }))
  };
}

/** Set SCREENSHOTS_DIR to save full-page screenshots of key screens (for review / the report). */
async function snap(page: Page, name: string) {
  const dir = process.env.SCREENSHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

async function newPage(): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { page, errors };
}

describe("frontend in a real browser", { timeout: 300_000 }, () => {
  before(async () => {
    assert.ok(existsSync(DEPLOYMENT), "run `npm run e2e` from the repo root");
    const d = JSON.parse(readFileSync(DEPLOYMENT, "utf8"));
    mongod = await MongoMemoryServer.create();
    const chainEnv = { RPC_URL: "http://127.0.0.1:8545", EXPECTED_CHAIN_ID: "31337", VOTING_CONTRACT_ADDRESS: d.anonymousVoting };

    const MONITOR_TOKEN = "browser-e2e-monitor-token-".repeat(2);
    const backendEnv = { ...chainEnv, PORT: "4000", LOG_LEVEL: "error", MONGODB_URI: mongod.getUri(), JWT_SECRET: "browser-e2e-".repeat(4), START_BLOCK: String(d.deployBlock), CORS_ORIGINS, RELAYER_URL: "http://127.0.0.1:4001", RELAYER_MONITOR_TOKEN: MONITOR_TOKEN };
    await run(root("backend"), ["scripts/seed-mock-university.ts"], backendEnv);
    await run(root("backend"), ["scripts/create-admin.ts", "officer"], { ...backendEnv, ADMIN_PASSWORD: "officer-password-123" });
    start(root("backend"), ["src/server.ts"], backendEnv);
    start(root("relayer"), ["src/server.ts"], {
      ...chainEnv, PORT: "4001", LOG_LEVEL: "error", RELAYER_PRIVATE_KEY: RELAYER_KEY, STORE: "memory", CORS_ORIGINS,
      MIN_DELAY_MS: "0", MAX_DELAY_MS: "500", RECEIPT_POLL_MS: "250", MAX_FEE_GWEI: "0", RELAYER_MONITOR_TOKEN: MONITOR_TOKEN
    });
    start(root("frontend"), [root("node_modules/vite/bin/vite.js"), "preview", "--port", "5173", "--strictPort"], {});

    start(root("frontend"), [root("node_modules/vite/bin/vite.js"), "--port", "5174", "--strictPort"], {});

    await Promise.all([waitFor("http://127.0.0.1:4000/health"), waitFor("http://127.0.0.1:4001/health"), waitFor(UI), waitFor(DEV_UI)]);
    browser = await chromium.launch({ headless: true, ...findBrowser() });
  });

  after(async () => {
    await browser?.close();
    for (const c of children) c.kill();
    await mongod?.stop();
  });

  it("shows the election on the home page", async () => {
    const { page, errors } = await newPage();
    await page.goto(UI);
    await page.getByRole("heading", { name: "University Student Election" }).waitFor();
    assert.ok(await page.getByText("Voting open").first().isVisible());
    await page.getByText("Voting closes in").waitFor(); // countdown from the on-chain end time
    await snap(page, "01-home");
    await page.goto(`${UI}/login`);
    await page.getByLabel("University ID").waitFor();
    await snap(page, "02-login");
    assert.deepEqual(errors, []);
    await page.close();
  });

  it("signs a student in with mock university credentials", async () => {
    const { page, errors } = await newPage();
    await page.goto(`${UI}/login`);
    await page.getByLabel("University ID").fill("bcs-2022-001");
    await page.getByLabel("Password").fill("wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByText("University ID or password is incorrect.").waitFor();

    await page.getByLabel("Password").fill("Student@2026");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("heading", { name: "Welcome, Test Student 1" }).waitFor();
    assert.ok(await page.getByText("You are eligible to vote").isVisible());
    assert.ok(await page.getByText("Voting is open. Registration is closed.").isVisible());
    await snap(page, "03-student-dashboard");
    assert.deepEqual(errors, []);
    await page.close();
  });

  it("casts an anonymous vote in the browser; the relayer request carries no session", async () => {
    const { page, errors } = await newPage();
    // Sign in first, to prove the vote is still sent without the student's token.
    await page.goto(`${UI}/login`);
    await page.getByLabel("University ID").fill("BCS-2022-002");
    await page.getByLabel("Password").fill("Student@2026");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("heading", { name: /Welcome/ }).waitFor();

    const relayerRequests: { url: string; auth: string | undefined; cookie: string | undefined }[] = [];
    page.on("request", (r) => {
      if (r.url().startsWith("http://localhost:4001/api/votes")) relayerRequests.push({ url: r.url(), auth: r.headers()["authorization"], cookie: r.headers()["cookie"] });
    });

    await page.getByRole("link", { name: "Vote", exact: true }).click();
    await page.getByText("You're signed in to the student portal").waitFor();
    await snap(page, "04-vote-unlock");
    await page.getByLabel("Backup file").setInputFiles(backupFile("demo-voter-5"));
    await page.getByText("Choose a candidate").waitFor();
    await page.getByRole("radio", { name: /Bilal Ahmed/ }).check();
    await snap(page, "05-vote-choose");
    await page.getByRole("button", { name: "Review vote" }).click();
    await page.getByText("You are voting for").waitFor();
    await page.getByRole("button", { name: "Cast vote" }).click();
    await page.getByText("Your vote has been recorded").waitFor({ timeout: 180_000 });
    await snap(page, "06-vote-done");

    assert.ok(relayerRequests.length >= 1, "vote was sent to the relayer");
    for (const r of relayerRequests) {
      assert.equal(r.auth, undefined, "no Authorization header on relayer requests");
      assert.equal(r.cookie, undefined, "no cookies on relayer requests");
    }
    const e = (await (await fetch("http://127.0.0.1:4000/api/election")).json()) as any;
    assert.equal(e.onchain.candidates[1].votes, "1", "Bilal Ahmed's on-chain count went up");
    assert.deepEqual(errors, []);
    await page.close();
  });

  it("refuses a second vote from the same identity", async () => {
    const { page } = await newPage();
    await page.goto(`${UI}/vote`);
    await page.getByLabel("Backup file").setInputFiles(backupFile("demo-voter-5"));
    await page.getByRole("radio", { name: /Alice Khan/ }).check();
    await page.getByRole("button", { name: "Review vote" }).click();
    await page.getByRole("button", { name: "Cast vote" }).click();
    await page.getByText("A vote from this identity has already been recorded").waitFor({ timeout: 120_000 });
    await page.close();
  });

  it("follows a vote through to confirmation on the dev server (StrictMode)", async () => {
    const { page, errors } = await newPage();
    await page.goto(`${DEV_UI}/vote`);
    await page.getByLabel("Backup file").setInputFiles(backupFile("demo-voter-4"));
    await page.getByRole("radio", { name: /Chen Wei/ }).check();
    await page.getByRole("button", { name: "Review vote" }).click();
    await page.getByRole("button", { name: "Cast vote" }).click();
    await page.getByText("Your vote has been recorded").waitFor({ timeout: 60_000 });
    assert.deepEqual(errors, []);
    await page.close();
  });

  it("rejects an identity that isn't on the voter list, before any proof is made", async () => {
    const { page } = await newPage();
    await page.goto(`${UI}/vote`);
    await page.getByLabel("Backup file").setInputFiles(backupFile("someone-not-registered"));
    await page.getByText("This identity isn't on the voter list").waitFor();
    await page.close();
  });

  it("admin pages load and election details can be edited (MetaMask steps excluded)", async () => {
    const { page, errors } = await newPage();
    await page.goto(`${UI}/admin`);
    await page.getByRole("heading", { name: "Administrator sign in" }).waitFor(); // redirected
    await page.getByLabel("Username").fill("officer");
    await page.getByLabel("Password").fill("officer-password-123");
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.getByText("Election controls").waitFor();
    await page.getByText("Accepting votes").waitFor();
    await snap(page, "08-admin-overview");
    assert.ok(await page.getByText("MetaMask not found").first().isVisible(), "headless browser has no wallet");
    assert.ok(await page.getByText("Accepting votes").isVisible(), "relayer health is shown");
    assert.ok(await page.getByRole("button", { name: "Close voting" }).isDisabled(), "no wallet, no transactions");

    const adminNav = page.getByRole("navigation", { name: "Administration" });
    await adminNav.getByRole("link", { name: "Registrations" }).click();
    await page.getByRole("tab", { name: "Awaiting review" }).waitFor();
    await page.getByText("No registrations here.").waitFor();

    await adminNav.getByRole("link", { name: "Voter list" }).click();
    await page.getByText("Voting has opened, so the voter list is final.").waitFor();

    await adminNav.getByRole("link", { name: "Transactions" }).click();
    await page.getByRole("cell", { name: "Confirmed" }).first().waitFor(); // the vote cast earlier in this run
    await snap(page, "10-admin-transactions");

    await adminNav.getByRole("link", { name: "Students" }).click();
    await page.getByText("BCS-2022-001").waitFor(); // signed in earlier in this run

    await adminNav.getByRole("link", { name: "Election details" }).click();
    await page.getByLabel("Description").fill("Annual student council election.");
    await page.getByLabel("Bilal Ahmed").fill("Final-year CS student.");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByText("Election details saved.").waitFor();

    await page.goto(UI);
    await page.getByText("Annual student council election.").waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  });

  it("shows on-chain results", async () => {
    const { page, errors } = await newPage();
    await page.goto(`${UI}/results`);
    await page.getByText("Votes cast").waitFor();
    await page.getByText("Verify these results").waitFor();
    await snap(page, "07-results");
    await page.setViewportSize({ width: 390, height: 844 });
    await snap(page, "09-results-mobile");
    assert.ok(await page.getByText("Bilal Ahmed").isVisible());
    assert.deepEqual(errors, []);
    await page.close();
  });

  it("closes automatically when the voting time runs out", async () => {
    // Fast-forward the local chain past the seeded 24-hour voting period. No transaction closes it.
    const rpc = (method: string, params: unknown[] = []) =>
      fetch("http://127.0.0.1:8545", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    await rpc("evm_increaseTime", [25 * 60 * 60]);
    await rpc("evm_mine");

    const { page, errors } = await newPage();
    const end = Date.now() + 20_000; // the backend caches chain reads for a few seconds
    for (;;) {
      await page.goto(`${UI}/results`);
      await page.getByText("Votes cast").waitFor();
      if (await page.getByText("These results are final.").isVisible()) break;
      if (Date.now() > end) throw new Error("results never showed as final");
      await page.waitForTimeout(1000);
    }
    await snap(page, "11-results-final");

    await page.goto(`${UI}/vote`);
    await page.getByText("Voting has ended").first().waitFor();

    // The relayer refuses late votes too (the contract checks the deadline before anything else).
    const late = await fetch("http://127.0.0.1:4001/api/votes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ proof: { merkleTreeDepth: "1", merkleTreeRoot: "1", nullifier: "777", message: "0", scope: "1", points: ["1", "2", "3", "4", "5", "6", "7", "8"] } })
    });
    assert.equal(late.status, 409);
    assert.equal(((await late.json()) as any).error.code, "VOTING_ENDED");
    assert.deepEqual(errors, []);
    await page.close();
  });
});
