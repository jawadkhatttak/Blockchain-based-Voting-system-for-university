import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createLogger } from "../../src/logger.ts";
import { toStored } from "../../src/proof.ts";
import { MemoryJobStore } from "../../src/store/memory.ts";
import { Submitter } from "../../src/submitter.ts";
import { FakeChain, MONITOR_TOKEN, TEST_SUBMITTER_OPTS, proofBody, startRelayer } from "./helpers.ts";

type Relayer = Awaited<ReturnType<typeof startRelayer>>;
let relayer: Relayer | undefined;
const start = async (opts?: Parameters<typeof startRelayer>[0]) => (relayer = await startRelayer(opts));
afterEach(async () => {
  await relayer?.close();
  relayer = undefined;
});

describe("request validation", () => {
  const bad: [string, unknown][] = [
    ["missing proof", {}],
    ["7 points", { proof: { ...proofBody().proof, points: ["1", "2", "3", "4", "5", "6", "7"] } }],
    ["hex value", { proof: { ...proofBody().proof, nullifier: "0x1f" } }],
    ["negative value", { proof: { ...proofBody().proof, message: "-1" } }],
    ["value above uint256", { proof: { ...proofBody().proof, scope: (2n ** 256n).toString() } }],
    ["depth 0", { proof: { ...proofBody().proof, merkleTreeDepth: "0" } }],
    ["extra field", { proof: proofBody().proof, studentId: "S123" }],
    ["extra proof field", { proof: { ...proofBody().proof, voter: "x" } }]
  ];
  for (const [name, body] of bad) {
    it(`rejects ${name} with 400`, async () => {
      const r = await start();
      const res = await r.post(body);
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, "INVALID_REQUEST");
      assert.equal(r.chain.sent.length, 0);
    });
  }

  it("rejects malformed JSON and oversized bodies", async () => {
    const r = await start();
    assert.equal((await r.post("{not json", true)).status, 400);
    const huge = await r.post({ proof: { ...proofBody().proof, padding: "x".repeat(10_000) } });
    assert.equal(huge.status, 413);
  });
});

describe("vote submission", () => {
  it("accepts a valid vote, submits it, and reports confirmation without exposing the proof", async () => {
    const r = await start();
    const res = await r.post(proofBody("777"));
    assert.equal(res.status, 202);
    assert.equal(res.body.status, "queued");
    assert.equal(res.body.proof, undefined);

    const job = await r.waitFor(res.body.id, ["confirmed"]);
    assert.equal(job.proof, null, "proof is cleared once the job finishes");
    assert.equal(r.chain.sent.length, 1);
    assert.equal(r.chain.sent[0].gasLimit, 360_000n, "gas estimate + 20%");

    const status = await r.get(`/api/votes/${res.body.id}`);
    assert.equal(status.status, 200);
    assert.deepEqual(Object.keys(status.body).sort(), ["blockNumber", "error", "id", "status", "txHash"]);
    assert.equal(status.body.status, "confirmed");
    assert.match(status.body.txHash, /^0x[0-9a-f]{64}$/);
  });

  it("is idempotent: resubmitting the same nullifier returns the original job and sends once", async () => {
    const r = await start({ submitter: { minDelayMs: 100, maxDelayMs: 100 } });
    const first = await r.post(proofBody("555"));
    const again = await r.post(proofBody("555"));
    assert.equal(first.status, 202);
    assert.equal(first.body.existing, undefined);
    assert.equal(again.status, 200);
    assert.equal(again.body.id, first.body.id);
    assert.equal(again.body.existing, true, "flagged as the earlier submission");

    await r.waitFor(first.body.id, ["confirmed"]);
    const afterConfirm = await r.post(proofBody("555"));
    assert.equal(afterConfirm.status, 200, "a retry after confirmation gets the receipt, not an error");
    assert.equal(afterConfirm.body.status, "confirmed");
    assert.equal(r.chain.sent.length, 1);
  });

  it("returns the contract's rejection without storing or sending anything", async () => {
    const r = await start();
    for (const [code, http] of [["ALREADY_VOTED", 409], ["ELECTION_NOT_OPEN", 409], ["NOT_ELIGIBLE", 422], ["INVALID_PROOF", 422]] as const) {
      r.chain.rejectWith = code;
      const res = await r.post(proofBody("42"));
      assert.equal(res.status, http);
      assert.equal(res.body.error.code, code);
    }
    assert.equal(await r.store.findByNullifier("42"), null);
    assert.equal(r.chain.sent.length, 0);
  });

  it("answers 503 when the RPC is down or the relayer is unhealthy", async () => {
    const r = await start();
    r.chain.simulationDown = true;
    assert.equal((await r.post(proofBody("1"))).status, 503);

    r.chain.simulationDown = false;
    r.health.acceptingVotes = false;
    const res = await r.post(proofBody("2"));
    assert.equal(res.status, 503);
    assert.equal(res.body.error.code, "RELAYER_UNAVAILABLE");
    assert.equal((await r.get("/health")).status, 503);
  });

  it("retries a transient send failure and then confirms", async () => {
    const r = await start();
    r.chain.sendFailures = 2;
    const res = await r.post(proofBody("31"));
    const job = await r.waitFor(res.body.id, ["confirmed", "failed"]);
    assert.equal(job.status, "confirmed");
    assert.equal(job.attempts, 3);
  });

  it("gives up after maxAttempts, and lets the voter retry afterwards", async () => {
    const r = await start();
    r.chain.sendFailures = 3;
    const res = await r.post(proofBody("32"));
    const failed = await r.waitFor(res.body.id, ["confirmed", "failed"]);
    assert.equal(failed.status, "failed");
    assert.equal(failed.error, "RELAY_ERROR");
    assert.equal(failed.proof, null);

    const retry = await r.post(proofBody("32"));
    assert.equal(retry.status, 202);
    assert.notEqual(retry.body.id, res.body.id);
    assert.equal((await r.waitFor(retry.body.id, ["confirmed", "failed"])).status, "confirmed");
  });

  it("re-checks the contract before sending and fails the job if the vote became invalid", async () => {
    const r = await start({ submitter: { minDelayMs: 100, maxDelayMs: 100 } });
    const res = await r.post(proofBody("61"));
    assert.equal(res.status, 202);
    r.chain.rejectWith = "ELECTION_NOT_OPEN"; // admin closed voting during the delay
    const job = await r.waitFor(res.body.id, ["failed", "confirmed"]);
    assert.equal(job.error, "ELECTION_NOT_OPEN");
    assert.equal(r.chain.sent.length, 0);
  });

  it("marks a reverted transaction as failed", async () => {
    const r = await start();
    r.chain.receipt = "reverted";
    const res = await r.post(proofBody("71"));
    const job = await r.waitFor(res.body.id, ["failed", "confirmed"]);
    assert.equal(job.error, "TX_REVERTED");
  });

  it("marks a transaction that never confirms as TX_TIMEOUT", async () => {
    const r = await start();
    r.chain.receipt = "pending";
    const res = await r.post(proofBody("72"));
    const job = await r.waitFor(res.body.id, ["failed", "confirmed"]);
    assert.equal(job.error, "TX_TIMEOUT");
  });
});

describe("HTTP surface", () => {
  it("rate-limits vote submissions", async () => {
    const r = await start({ postsPerMinute: 2 });
    await r.post(proofBody("1"));
    await r.post(proofBody("2"));
    const third = await r.post(proofBody("3"));
    assert.equal(third.status, 429);
    assert.equal(third.body.error.code, "RATE_LIMITED");
  });

  it("returns 404 for unknown or malformed job ids and unknown routes", async () => {
    const r = await start();
    assert.equal((await r.get("/api/votes/00000000-0000-4000-8000-000000000000")).status, 404);
    assert.equal((await r.get("/api/votes/not-a-uuid")).status, 404);
    assert.equal((await r.get("/nope")).status, 404);
  });
});

describe("admin job monitoring", () => {
  it("requires the monitoring token", async () => {
    const r = await start();
    assert.equal((await r.get("/api/admin/jobs")).status, 401);
    assert.equal((await r.get("/api/admin/jobs", "wrong-token")).status, 401);
    assert.equal((await r.get("/api/admin/jobs", "x".repeat(MONITOR_TOKEN.length))).status, 401);
    assert.equal((await r.get("/api/admin/jobs", MONITOR_TOKEN)).status, 200);
  });

  it("is disabled when no token is configured", async () => {
    const r = await start({ monitorToken: null });
    assert.equal((await r.get("/api/admin/jobs", MONITOR_TOKEN)).status, 401);
  });

  it("reports counts and job status without timestamps, nullifiers or proofs", async () => {
    const r = await start();
    const ok = await r.post(proofBody("81"));
    await r.waitFor(ok.body.id, ["confirmed"]);
    r.chain.receipt = "reverted";
    const bad = await r.post(proofBody("82"));
    await r.waitFor(bad.body.id, ["failed"]);

    const all = await r.get("/api/admin/jobs", MONITOR_TOKEN);
    assert.deepEqual(all.body.counts, { queued: 0, submitted: 0, confirmed: 1, failed: 1 });
    assert.equal(all.body.jobs.length, 2);
    assert.deepEqual(Object.keys(all.body.jobs[0]).sort(), ["attempts", "blockNumber", "error", "id", "status", "stuck", "txHash"]);

    const failed = await r.get("/api/admin/jobs?status=failed", MONITOR_TOKEN);
    assert.equal(failed.body.jobs.length, 1);
    assert.equal(failed.body.jobs[0].error, "TX_REVERTED");
    assert.equal((await r.get("/api/admin/jobs?status=nope", MONITOR_TOKEN)).status, 400);
  });

  it("flags a job that has been unfinished for too long", async () => {
    const r = await start({ submitter: { minDelayMs: 60_000, maxDelayMs: 60_000 } });
    await r.post(proofBody("83")); // stays queued during the long delay
    assert.equal((await r.get("/api/admin/jobs", MONITOR_TOKEN)).body.jobs[0].stuck, false);

    const old = new Date(Date.now() - 11 * 60_000);
    await r.store.insertIfAbsent({
      id: "22222222-2222-4222-8222-222222222222", nullifier: "84", status: "submitted", proof: null,
      txHash: "0xabc", blockNumber: null, error: null, attempts: 1, createdAt: old, updatedAt: old
    });
    const jobs = (await r.get("/api/admin/jobs?status=submitted", MONITOR_TOKEN)).body.jobs;
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].stuck, true);
  });
});

describe("voting deadline", () => {
  it("skips the privacy delay when voting is about to end", async () => {
    const jobs: string[] = [];
    const store = new MemoryJobStore();
    const chain = new FakeChain();
    const opts = { ...TEST_SUBMITTER_OPTS, minDelayMs: 30_000, maxDelayMs: 30_000 };
    const now = new Date();
    for (const [id, nullifier] of [["33333333-3333-4333-8333-333333333333", "91"], ["44444444-4444-4444-8444-444444444444", "92"]] as const) {
      jobs.push(id);
      await store.insertIfAbsent({
        id, nullifier, status: "queued", txHash: null, blockNumber: null, error: null, attempts: 0, createdAt: now, updatedAt: now,
        proof: toStored({ merkleTreeDepth: 2n, merkleTreeRoot: 1n, nullifier: BigInt(nullifier), message: 0n, scope: 9n, points: [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n] })
      });
    }
    const soon = new Submitter(chain, store, createLogger("silent"), opts, () => Date.now() + 45_000);
    const later = new Submitter(chain, store, createLogger("silent"), opts, () => Date.now() + 3_600_000);
    soon.schedule(jobs[0]);
    later.schedule(jobs[1]);
    const end = Date.now() + 2000;
    while ((await store.get(jobs[0]))?.status !== "confirmed" && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    soon.stop();
    later.stop();
    assert.equal((await store.get(jobs[0]))?.status, "confirmed", "sent at once near the deadline");
    assert.equal((await store.get(jobs[1]))?.status, "queued", "normal random delay otherwise");
  });

  it("reports VOTING_ENDED once the time is up", async () => {
    const r = await start();
    r.chain.rejectWith = "VOTING_ENDED";
    const res = await r.post(proofBody("93"));
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "VOTING_ENDED");
    assert.equal(res.body.error.message, "Voting has ended.");
  });
});

describe("restart recovery", () => {
  it("resumes queued jobs left in the store", async () => {
    const chain = new FakeChain();
    const store = new MemoryJobStore();
    const now = new Date();
    await store.insertIfAbsent({
      id: "11111111-1111-4111-8111-111111111111",
      nullifier: "900",
      status: "queued",
      proof: toStored({ merkleTreeDepth: 2n, merkleTreeRoot: 1n, nullifier: 900n, message: 0n, scope: 9n, points: [1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n] }),
      txHash: null,
      blockNumber: null,
      error: null,
      attempts: 0,
      createdAt: now,
      updatedAt: now
    });
    const submitter = new Submitter(chain, store, createLogger("silent"), TEST_SUBMITTER_OPTS);
    await submitter.recover();
    const end = Date.now() + 2000;
    while ((await store.get("11111111-1111-4111-8111-111111111111"))?.status !== "confirmed" && Date.now() < end) {
      await new Promise((res) => setTimeout(res, 10));
    }
    submitter.stop();
    assert.equal((await store.get("11111111-1111-4111-8111-111111111111"))?.status, "confirmed");
  });
});
