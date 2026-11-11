/**
 * End-to-end: real relayer process -> local Hardhat chain -> AnonymousVoting + Semaphore,
 * with real zero-knowledge proofs. Expects a node at 127.0.0.1:8545 that was deployed and seeded
 * by contracts/scripts/deploy.ts and seed-local.ts. Run it via `npm run e2e` at the repo root.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { Contract, JsonRpcProvider } from "ethers";
import { Group } from "@semaphore-protocol/group";
import { Identity } from "@semaphore-protocol/identity";
import { generateProof } from "@semaphore-protocol/proof";

const RPC = "http://127.0.0.1:8545";
const PORT = 4911;
const BASE = `http://127.0.0.1:${PORT}`;
const DEPLOYMENT = new URL("../../../contracts/deployments/localhost.json", import.meta.url);
// Hardhat's well-known dev account #1 (account #0 is the admin). Public key — local chain only.
const RELAYER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

// Must match contracts/scripts/seed-local.ts (same order => same Merkle root).
const voters = [1, 2, 3, 4, 5].map((i) => new Identity(`demo-voter-${i}`));
const group = new Group(voters.map((v) => v.commitment));

let relayer: ChildProcess;
let deployment: { anonymousVoting: string; scope: string };
let voting: Contract;
let provider: JsonRpcProvider;

async function waitForHealth(timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("relayer did not become healthy");
}

async function submit(proof: unknown) {
  const res = await fetch(`${BASE}/api/votes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ proof })
  });
  return { status: res.status, body: (await res.json()) as any };
}

async function waitForJob(id: string, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const body = (await (await fetch(`${BASE}/api/votes/${id}`)).json()) as any;
    if (body.status === "confirmed" || body.status === "failed") return body;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`job ${id} did not finish`);
}

describe("relayer end-to-end (local chain)", { timeout: 300_000 }, () => {
  before(async () => {
    assert.ok(existsSync(DEPLOYMENT), "contracts/deployments/localhost.json missing: run `npm run e2e` from the repo root");
    deployment = JSON.parse(readFileSync(DEPLOYMENT, "utf8"));
    provider = new JsonRpcProvider(RPC);
    voting = new Contract(
      deployment.anonymousVoting,
      ["function getResults() view returns (string[] names, uint256[] votes)", "function totalVotes() view returns (uint256)"],
      provider
    );

    relayer = spawn(process.execPath, ["src/server.ts"], {
      cwd: new URL("../..", import.meta.url),
      env: {
        ...process.env,
        SKIP_DOTENV: "1",
        PORT: String(PORT),
        LOG_LEVEL: "warn",
        RPC_URL: RPC,
        RELAYER_PRIVATE_KEY: RELAYER_KEY,
        VOTING_CONTRACT_ADDRESS: deployment.anonymousVoting,
        EXPECTED_CHAIN_ID: "31337",
        STORE: "memory",
        MIN_DELAY_MS: "0",
        MAX_DELAY_MS: "300",
        RETRY_BASE_MS: "200",
        RECEIPT_TIMEOUT_MS: "10000",
        RECEIPT_POLL_MS: "200",
        MAX_FEE_GWEI: "0"
      },
      stdio: ["ignore", "ignore", "inherit"]
    });
    await waitForHealth();
  });

  after(async () => {
    relayer?.kill();
    provider?.destroy();
    await (globalThis as any).curve_bn128?.terminate?.();
  });

  it("relays votes from three students and the on-chain tally matches", async () => {
    const choices = [0, 2, 0];
    // Generate proofs one at a time (as each student's browser would): snarkjs caches a single
    // worker pool globally, and parallel first calls would each spin up their own and leak it.
    const proofs = [];
    for (const [i, c] of choices.entries()) proofs.push(await generateProof(voters[i], group, c, deployment.scope));
    // ...but submit them to the relayer concurrently.
    const accepted = await Promise.all(proofs.map(submit));
    for (const a of accepted) assert.equal(a.status, 202, JSON.stringify(a.body));

    const done = await Promise.all(accepted.map((a) => waitForJob(a.body.id)));
    for (const d of done) {
      assert.equal(d.status, "confirmed", JSON.stringify(d));
      assert.match(d.txHash, /^0x[0-9a-f]{64}$/);
    }

    const [names, votes] = await voting.getResults();
    assert.deepEqual([...names], ["Alice Khan", "Bilal Ahmed", "Chen Wei"]);
    assert.deepEqual([...votes], [2n, 0n, 1n]);
    assert.equal(await voting.totalVotes(), 3n);
  });

  it("returns the original job when a student resubmits the same proof", async () => {
    const proof = await generateProof(voters[0], group, 0, deployment.scope);
    const res = await fetch(`${BASE}/api/votes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ proof })
    });
    const body = (await res.json()) as any;
    assert.equal(res.status, 200);
    assert.equal(body.status, "confirmed");
  });

  it("rejects an identity that is not in the eligible group", async () => {
    const outsider = new Identity("not-a-registered-student");
    const fakeGroup = new Group([...voters.map((v) => v.commitment), outsider.commitment]);
    const proof = await generateProof(outsider, fakeGroup, 1, deployment.scope);
    const res = await fetch(`${BASE}/api/votes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ proof })
    });
    assert.equal(res.status, 422);
    assert.equal(((await res.json()) as any).error.code, "NOT_ELIGIBLE");
  });

  it("rejects a tampered candidate", async () => {
    const proof = await generateProof(voters[3], group, 0, deployment.scope);
    const res = await fetch(`${BASE}/api/votes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ proof: { ...proof, message: "1" } })
    });
    assert.equal(res.status, 422);
    assert.equal(((await res.json()) as any).error.code, "INVALID_PROOF");
  });

  it("tally is unchanged by the rejected attempts", async () => {
    assert.equal(await voting.totalVotes(), 3n);
  });
});
