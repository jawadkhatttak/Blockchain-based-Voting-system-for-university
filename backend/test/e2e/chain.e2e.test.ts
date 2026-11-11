/**
 * Real-chain check of EthersElectionReader against the local node seeded by
 * contracts/scripts/seed-local.ts. Run via `npm run e2e` at the repo root.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import { Group } from "@semaphore-protocol/group";
import { Identity } from "@semaphore-protocol/identity";
import { EthersElectionReader, type GroupScanState } from "../../src/chain.ts";

const DEPLOYMENT = new URL("../../../contracts/deployments/localhost.json", import.meta.url);

describe("EthersElectionReader (local chain)", () => {
  assert.ok(existsSync(DEPLOYMENT), "run `npm run e2e` from the repo root");
  const d = JSON.parse(readFileSync(DEPLOYMENT, "utf8"));
  // logChunkSize 1 forces many small eth_getLogs calls, exercising the chunked scan.
  const reader = new EthersElectionReader({ rpcUrl: "http://127.0.0.1:8545", contractAddress: d.anonymousVoting, startBlock: d.deployBlock, logChunkSize: 1, cacheMs: 0 });
  after(() => reader.destroy());

  const demo = [1, 2, 3, 4, 5].map((i) => new Identity(`demo-voter-${i}`).commitment.toString());

  it("reads the election snapshot", async () => {
    const s = await reader.snapshot();
    assert.equal(s.chainId, "31337");
    assert.equal(s.status, "Open");
    assert.deepEqual(s.candidates.map((c) => c.name), ["Alice Khan", "Bilal Ahmed", "Chen Wei"]);
    assert.equal(s.voterCount, "5");
    assert.equal(s.scope, d.scope);
    assert.ok(s.votingEndsAt && s.votingEndsAt > Date.now() / 1000, "seeded election ends in the future");
  });

  it("rebuilds the voter group from events, matching the on-chain root", async () => {
    const g = await reader.group();
    assert.deepEqual(g.members, demo);
    assert.equal(g.root, new Group(demo.map(BigInt)).root.toString());
  });

  it("checks membership", async () => {
    assert.deepEqual(await reader.hasMembers([demo[0], "12345"]), [true, false]);
  });

  const memoryStore = (initial: GroupScanState | null = null) => {
    const s = {
      state: initial,
      saves: 0,
      clears: 0,
      async load() { return s.state; },
      async save(state: GroupScanState) { s.state = { members: [...state.members], scannedTo: state.scannedTo }; s.saves++; },
      async clear() { s.state = null; s.clears++; }
    };
    return s;
  };
  const makeReader = (store: ReturnType<typeof memoryStore>, startBlock: number = d.deployBlock) =>
    new EthersElectionReader({ rpcUrl: "http://127.0.0.1:8545", contractAddress: d.anonymousVoting, startBlock, logChunkSize: 1, cacheMs: 0, store });

  it("saves its progress and restores it without replaying any logs", async () => {
    const store = memoryStore();
    const first = makeReader(store);
    assert.deepEqual((await first.group()).members, demo);
    first.destroy();
    assert.deepEqual(store.state?.members, demo);

    // A start block beyond every event: only the restored state can supply the members.
    const restored = makeReader(store, store.state!.scannedTo);
    assert.deepEqual((await restored.group()).members, demo);
    restored.destroy();
    assert.equal(store.clears, 0);
  });

  it("recovers from corrupted saved progress by rebuilding from the deployment block", async () => {
    const head = (await reader.snapshot()).blockNumber;
    const store = memoryStore({ members: ["111", "222"], scannedTo: head });
    const r = makeReader(store);
    const g = await r.group();
    r.destroy();
    assert.deepEqual(g.members, demo);
    assert.equal(store.clears, 1);
    assert.deepEqual(store.state?.members, demo);
  });
});

describe("backend server (real process, local chain, in-memory MongoDB)", { timeout: 120_000 }, () => {
  const PORT = 4912;
  const BASE = `http://127.0.0.1:${PORT}`;
  let mongod: MongoMemoryServer;
  let server: ChildProcess;
  let env: NodeJS.ProcessEnv;
  const cwd = new URL("../..", import.meta.url);

  const runScript = (args: string[], extra: NodeJS.ProcessEnv = {}) =>
    new Promise<string>((resolve, reject) => {
      const p = spawn(process.execPath, args, { cwd, env: { ...env, ...extra } });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (out += d));
      p.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`${args.join(" ")} failed:\n${out}`))));
    });

  before(async () => {
    mongod = await MongoMemoryServer.create();
    const d = JSON.parse(readFileSync(DEPLOYMENT, "utf8"));
    env = {
      ...process.env,
      SKIP_DOTENV: "1",
      PORT: String(PORT),
      LOG_LEVEL: "error",
      MONGODB_URI: mongod.getUri(),
      JWT_SECRET: "e2e-".repeat(10),
      RPC_URL: "http://127.0.0.1:8545",
      VOTING_CONTRACT_ADDRESS: d.anonymousVoting,
      START_BLOCK: String(d.deployBlock),
      EXPECTED_CHAIN_ID: "31337"
    };
    await runScript(["scripts/seed-mock-university.ts"]);
    await runScript(["scripts/create-admin.ts", "e2e-admin"], { ADMIN_PASSWORD: "e2e-admin-password" });

    server = spawn(process.execPath, ["src/server.ts"], { cwd, env, stdio: ["ignore", "ignore", "inherit"] });
    const end = Date.now() + 30_000;
    while (Date.now() < end) {
      try {
        if ((await fetch(`${BASE}/health`)).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("backend did not start");
  });

  after(async () => {
    server?.kill();
    await mongod?.stop();
  });

  const post = async (path: string, body: unknown, token?: string) => {
    const res = await fetch(BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body)
    });
    return { status: res.status, body: (await res.json()) as any };
  };

  it("serves the on-chain election and the verified voter group", async () => {
    const e = (await (await fetch(`${BASE}/api/election`)).json()) as any;
    assert.equal(e.onchain.status, "Open");
    assert.equal(e.onchain.candidates.length, 3);
    const g = (await (await fetch(`${BASE}/api/election/group`)).json()) as any;
    assert.equal(g.members.length, 5);
  });

  it("logs in a seeded demo student and the created admin", async () => {
    const s = await post("/api/auth/student/login", { universityId: "BCS-2022-001", password: "Student@2026" });
    assert.equal(s.status, 200);
    assert.equal(s.body.student.eligible, true);
    const a = await post("/api/auth/admin/login", { username: "e2e-admin", password: "e2e-admin-password" });
    assert.equal(a.status, 200);

    // The seeded election is already Open, so registration must be refused.
    const r = await post("/api/student/registration", { commitment: "123456789", acceptNoRecoveryPolicy: true }, s.body.token);
    assert.equal(r.body.error.code, "REGISTRATION_CLOSED");

    const sync = await post("/api/admin/sync", {}, a.body.token);
    assert.equal(sync.body.chainVoterCount, 5);
    assert.equal(sync.body.consistent, false, "the 5 demo voters were added outside the backend");
  });
});
