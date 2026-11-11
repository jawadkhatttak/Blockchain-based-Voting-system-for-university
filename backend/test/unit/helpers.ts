import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { MongoClient } from "mongodb";
import { MongoMemoryServer } from "mongodb-memory-server";
import { createApp } from "../../src/app.ts";
import { hashPassword } from "../../src/auth/passwords.ts";
import { TokenService } from "../../src/auth/tokens.ts";
import type { ElectionReader, ElectionSnapshot, ElectionStatus, GroupSnapshot } from "../../src/chain.ts";
import { collections, ensureIndexes } from "../../src/db.ts";
import { createLogger } from "../../src/logger.ts";
import type { JobStatus, RelayerJobs, RelayerMonitor } from "../../src/relayerMonitor.ts";
import { MockUniversityProvider, type MockUniversityStudentDoc } from "../../src/university/mock.ts";

export const PASSWORD = "Student@2026";
export const ADMIN = { username: "admin", password: "correct-horse-battery" };

/** Stand-in for the chain: tests decide the election status and which commitments are members. */
export class FakeChain implements ElectionReader {
  status: ElectionStatus = "Setup";
  votingEndsAt: number | null = null;
  members: string[] = [];
  down = false;

  async snapshot(): Promise<ElectionSnapshot> {
    if (this.down) throw new Error("rpc down");
    return {
      chainId: "31337",
      contractAddress: "0x00000000000000000000000000000000000000c0",
      semaphoreAddress: "0x00000000000000000000000000000000000000c1",
      groupId: "0",
      scope: "123",
      name: "Test Election",
      status: this.status,
      candidates: [{ id: 0, name: "A", votes: "0" }, { id: 1, name: "B", votes: "0" }],
      totalVotes: "0",
      voterCount: String(this.members.length),
      votingEndsAt: this.votingEndsAt,
      blockNumber: 1
    };
  }
  async hasMembers(cs: string[]) {
    if (this.down) throw new Error("rpc down");
    return cs.map((c) => this.members.includes(c));
  }
  async group(): Promise<GroupSnapshot> {
    if (this.down) throw new Error("rpc down");
    return { groupId: "0", members: [...this.members], root: "0", blockNumber: 1 };
  }
  /** Simulates the admin's MetaMask addVoters transaction landing. */
  addVoters(cs: string[]) {
    this.members.push(...cs);
  }
}

/** Stand-in for the relayer's monitoring endpoint. */
export class FakeRelayer implements RelayerMonitor {
  down = false;
  lastQuery: { status?: string; limit: number } | null = null;
  async jobs(query: { status?: JobStatus; limit: number }): Promise<RelayerJobs> {
    if (this.down) throw new Error("relayer down");
    this.lastQuery = query;
    return {
      counts: { queued: 0, submitted: 1, confirmed: 2, failed: 0 },
      jobs: [{ id: "job-1", status: "submitted", txHash: "0xabc", blockNumber: null, error: null, attempts: 1, stuck: false }]
    };
  }
}

let mongod: MongoMemoryServer | undefined;
export async function startMongo() {
  mongod ??= await MongoMemoryServer.create();
  return mongod.getUri();
}
export async function stopMongo() {
  await mongod?.stop();
  mongod = undefined;
}

const UNIVERSITY: Omit<MockUniversityStudentDoc, "passwordHash">[] = [
  { _id: "BCS-001", name: "Student One", program: "BSCS", enrollmentStatus: "active" },
  { _id: "BCS-002", name: "Student Two", program: "BSCS", enrollmentStatus: "active" },
  { _id: "BCS-003", name: "Student Three", program: "BSSE", enrollmentStatus: "active" },
  { _id: "BCS-090", name: "Suspended Student", program: "BSCS", enrollmentStatus: "suspended" }
];

let dbCounter = 0;

/** Fresh databases + app per test. */
export async function startBackend(opts: { loginPerAccount?: number; noRelayer?: boolean } = {}) {
  const uri = await startMongo();
  const client = new MongoClient(uri);
  await client.connect();
  const n = ++dbCounter;
  const appDb = client.db(`app_${n}`);
  const uniDb = client.db(`uni_${n}`);

  const hash = await hashPassword(PASSWORD);
  await uniDb.collection<MockUniversityStudentDoc>("students").insertMany(UNIVERSITY.map((s) => ({ ...s, passwordHash: hash })));

  const cols = collections(appDb);
  await ensureIndexes(cols);
  await cols.admins.insertOne({ _id: ADMIN.username, passwordHash: await hashPassword(ADMIN.password), createdAt: new Date() });

  const chain = new FakeChain();
  const relayer = new FakeRelayer();
  const tokens = new TokenService("x".repeat(40), { student: 30, admin: 60 });
  const app = createApp(
    { cols, university: new MockUniversityProvider(uniDb), chain, tokens, log: createLogger("silent"), relayer: opts.noRelayer ? null : relayer },
    { corsOrigins: ["http://localhost:5173"], trustProxy: false, requestsPerMinute: 10_000, login: { perIpPer15Min: 10_000, perAccountPer15Min: opts.loginPerAccount ?? 10_000 } }
  );
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function call(method: string, path: string, body?: unknown, token?: string) {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  const loginStudent = async (universityId: string) => {
    const r = await call("POST", "/api/auth/student/login", { universityId, password: PASSWORD });
    if (r.status !== 200) throw new Error(`login failed: ${JSON.stringify(r.body)}`);
    return r.body.token as string;
  };
  const loginAdmin = async () => (await call("POST", "/api/auth/admin/login", ADMIN)).body.token as string;

  const close = async () => {
    await new Promise((r) => server.close(r));
    await client.close();
  };

  return { cols, chain, relayer, call, loginStudent, loginAdmin, close, appDb };
}

/** Distinct, valid commitments. */
export const commitment = (n: number) => (10_000_000n + BigInt(n)).toString();
