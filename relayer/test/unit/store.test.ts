/**
 * Runs the same behaviour checks against both job stores: the in-memory one used in development
 * and the MongoDB one used with Atlas (here against a real mongod, for real unique-index behaviour).
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";
import { createLogger } from "../../src/logger.ts";
import { MemoryJobStore } from "../../src/store/memory.ts";
import { MongoJobStore } from "../../src/store/mongo.ts";
import type { JobStore, VoteJob } from "../../src/store/types.ts";
import { Submitter } from "../../src/submitter.ts";
import { FakeChain, TEST_SUBMITTER_OPTS, proofBody, startRelayer } from "./helpers.ts";

let mongod: MongoMemoryServer;
let dbCounter = 0;
const open: JobStore[] = [];

before(async () => {
  mongod = await MongoMemoryServer.create();
});
after(async () => {
  await Promise.all(open.map((s) => s.close()));
  await mongod.stop();
});

const STORES: [string, () => Promise<JobStore>][] = [
  ["memory", async () => new MemoryJobStore()],
  [
    "mongo",
    async () => {
      const s = await MongoJobStore.connect(mongod.getUri(), `relayer_test_${++dbCounter}`);
      open.push(s);
      return s;
    }
  ]
];

let n = 0;
function job(nullifier: string, patch: Partial<VoteJob> = {}): VoteJob {
  const now = new Date();
  return {
    id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    nullifier,
    status: "queued",
    proof: { merkleTreeDepth: "2", merkleTreeRoot: "1", nullifier, message: "0", scope: "9", points: ["1", "2", "3", "4", "5", "6", "7", "8"] },
    txHash: null,
    blockNumber: null,
    error: null,
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    ...patch
  };
}

for (const [name, make] of STORES) {
  describe(`${name} job store`, () => {
    it("stores a job and finds it by id and by nullifier", async () => {
      const s = await make();
      const j = job("1");
      assert.deepEqual(await s.insertIfAbsent(j), { inserted: true });
      assert.equal((await s.get(j.id))?.nullifier, "1");
      assert.equal((await s.findByNullifier("1"))?.id, j.id);
      assert.equal(await s.get("00000000-0000-4000-8000-ffffffffffff"), null);
      assert.equal(await s.findByNullifier("nope"), null);
    });

    it("returns the existing job for a duplicate nullifier", async () => {
      const s = await make();
      const first = job("2");
      await s.insertIfAbsent(first);
      const r = await s.insertIfAbsent(job("2"));
      assert.equal(r.inserted, false);
      assert.equal(!r.inserted && r.existing.id, first.id);
    });

    it("lets a retry replace a failed job, and only a failed one", async () => {
      const s = await make();
      const first = job("3");
      await s.insertIfAbsent(first);
      await s.update(first.id, { status: "failed", error: "RELAY_ERROR", proof: null });

      const retry = job("3");
      assert.deepEqual(await s.insertIfAbsent(retry), { inserted: true });
      assert.equal(await s.get(first.id), null);
      assert.equal((await s.findByNullifier("3"))?.id, retry.id);

      await s.update(retry.id, { status: "confirmed" });
      assert.equal((await s.insertIfAbsent(job("3"))).inserted, false);
    });

    it("lets exactly one of many concurrent submissions win", async () => {
      const s = await make();
      const results = await Promise.all(Array.from({ length: 8 }, () => s.insertIfAbsent(job("4"))));
      assert.equal(results.filter((r) => r.inserted).length, 1);
      assert.equal((await s.counts()).queued, 1);
    });

    it("applies updates, bumps updatedAt and clears the proof", async () => {
      const s = await make();
      const old = new Date(Date.now() - 60_000);
      const j = job("5", { createdAt: old, updatedAt: old });
      await s.insertIfAbsent(j);
      await s.update(j.id, { status: "confirmed", txHash: "0xabc", blockNumber: 7, proof: null, attempts: 2 });
      const saved = (await s.get(j.id))!;
      assert.equal(saved.status, "confirmed");
      assert.equal(saved.txHash, "0xabc");
      assert.equal(saved.blockNumber, 7);
      assert.equal(saved.proof, null);
      assert.equal(saved.attempts, 2);
      assert.ok(saved.updatedAt.getTime() > old.getTime());
    });

    it("lists newest first with filters and limits, and counts by status", async () => {
      const s = await make();
      const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m));
      const a = job("6", { createdAt: at(1) });
      const b = job("7", { createdAt: at(3) });
      const c = job("8", { createdAt: at(2) });
      for (const j of [a, b, c]) await s.insertIfAbsent(j);
      await s.update(c.id, { status: "failed", error: "TX_REVERTED" });

      assert.deepEqual((await s.list({ limit: 10 })).map((j) => j.id), [b.id, c.id, a.id]);
      assert.deepEqual((await s.list({ limit: 1 })).map((j) => j.id), [b.id]);
      assert.deepEqual((await s.list({ status: "failed", limit: 10 })).map((j) => j.id), [c.id]);
      assert.deepEqual(await s.counts(), { queued: 2, submitted: 0, confirmed: 0, failed: 1 });
      assert.deepEqual((await s.findByStatus(["queued"])).map((j) => j.id).sort(), [a.id, b.id].sort());
    });

    it("carries a vote from request to confirmation through the store", async () => {
      const store = await make();
      const r = await startRelayer({ store });
      try {
        const res = await r.post(proofBody("9001"));
        assert.equal(res.status, 202);
        const done = await r.waitFor(res.body.id, ["confirmed", "failed"]);
        assert.equal(done.status, "confirmed");
        assert.equal(done.proof, null);
        assert.equal((await r.post(proofBody("9001"))).body.existing, true);
      } finally {
        await r.close();
      }
    });

    it("resumes submitted transactions after a restart", async () => {
      const store = await make();
      const j = job("10", { status: "submitted", txHash: "0x" + "ab".repeat(32) });
      await store.insertIfAbsent(j);
      const submitter = new Submitter(new FakeChain(), store, createLogger("silent"), TEST_SUBMITTER_OPTS);
      await submitter.recover();
      const end = Date.now() + 3000;
      while ((await store.get(j.id))?.status !== "confirmed" && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
      submitter.stop();
      assert.equal((await store.get(j.id))?.status, "confirmed");
    });
  });
}
