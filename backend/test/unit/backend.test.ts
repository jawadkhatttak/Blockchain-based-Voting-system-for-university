import assert from "node:assert/strict";
import { after, afterEach, describe, it } from "node:test";
import { Identity } from "@semaphore-protocol/identity";
import { DeploymentMismatchError, ensureDeployment, resetElectionData } from "../../src/db.ts";
import { SNARK_SCALAR_FIELD } from "../../src/validation.ts";
import { ADMIN, PASSWORD, commitment, startBackend, stopMongo } from "./helpers.ts";

type Backend = Awaited<ReturnType<typeof startBackend>>;
let b: Backend | undefined;
const start = async (opts?: Parameters<typeof startBackend>[0]) => (b = await startBackend(opts));
afterEach(async () => {
  await b?.close();
  b = undefined;
});
after(stopMongo);

const register = (token: string, c: string) =>
  b!.call("POST", "/api/student/registration", { commitment: c, acceptNoRecoveryPolicy: true }, token);

describe("student login (mock university)", () => {
  it("signs in with university credentials and stores no password", async () => {
    const be = await start();
    const r = await be.call("POST", "/api/auth/student/login", { universityId: "bcs-001", password: PASSWORD });
    assert.equal(r.status, 200);
    assert.ok(r.body.token);
    assert.deepEqual(r.body.student, { universityId: "BCS-001", name: "Student One", program: "BSCS", eligible: true });

    const doc = await be.cols.students.findOne({ _id: "BCS-001" });
    assert.deepEqual(Object.keys(doc!).sort(), ["_id", "blocked", "eligible", "name", "program"], "no password, no login timestamps");
  });

  it("gives the same error for a wrong password and an unknown student", async () => {
    const be = await start();
    const wrong = await be.call("POST", "/api/auth/student/login", { universityId: "BCS-001", password: "nope" });
    const unknown = await be.call("POST", "/api/auth/student/login", { universityId: "XYZ-999", password: "nope" });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
    assert.equal(wrong.body.error.code, "INVALID_CREDENTIALS");
  });

  it("lets an ineligible (suspended) student sign in but not register", async () => {
    const be = await start();
    const token = await be.loginStudent("BCS-090");
    const me = await be.call("GET", "/api/student/me", undefined, token);
    assert.equal(me.body.student.eligible, false);
    assert.equal(me.body.canRegister, false);
    const r = await register(token, commitment(1));
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, "NOT_ELIGIBLE");
  });

  it("rate-limits repeated logins against one account", async () => {
    const be = await start({ loginPerAccount: 3 });
    for (let i = 0; i < 3; i++) await be.call("POST", "/api/auth/student/login", { universityId: "BCS-002", password: "guess" + i });
    const r = await be.call("POST", "/api/auth/student/login", { universityId: "bcs-002", password: PASSWORD });
    assert.equal(r.status, 429);
  });
});

describe("authorization", () => {
  it("requires the right token for each area", async () => {
    const be = await start();
    const student = await be.loginStudent("BCS-001");
    const admin = await be.loginAdmin();
    assert.equal((await be.call("GET", "/api/student/me")).status, 401);
    assert.equal((await be.call("GET", "/api/student/me", undefined, "garbage")).status, 401);
    assert.equal((await be.call("GET", "/api/admin/overview", undefined, student)).status, 403);
    assert.equal((await be.call("GET", "/api/student/me", undefined, admin)).status, 403);
    assert.equal((await be.call("GET", "/api/admin/overview", undefined, admin)).status, 200);
  });

  it("rejects a wrong admin password", async () => {
    const be = await start();
    const r = await be.call("POST", "/api/auth/admin/login", { username: ADMIN.username, password: "wrong" });
    assert.equal(r.status, 401);
    const r2 = await be.call("POST", "/api/auth/admin/login", { username: "nobody", password: "wrong" });
    assert.deepEqual(r.body, r2.body);
  });
});

describe("voter registration", () => {
  it("accepts a real Semaphore commitment and reports status", async () => {
    const be = await start();
    const token = await be.loginStudent("BCS-001");
    const c = new Identity().commitment.toString();
    const r = await register(token, c);
    assert.equal(r.status, 201);
    assert.equal(r.body.status, "submitted");
    const me = await be.call("GET", "/api/student/me", undefined, token);
    assert.equal(me.body.registration.commitment, c);
    assert.equal(me.body.canRegister, true, "may still replace before approval");
  });

  it("validates commitments the same way the on-chain Merkle tree does", async () => {
    const be = await start();
    const token = await be.loginStudent("BCS-001");
    for (const bad of ["0", "-5", "0x1234", "12abc", SNARK_SCALAR_FIELD.toString(), (SNARK_SCALAR_FIELD + 1n).toString(), ""]) {
      const r = await register(token, bad);
      assert.equal(r.status, 400, `should reject ${bad}`);
    }
    const noConsent = await be.call("POST", "/api/student/registration", { commitment: commitment(1) }, token);
    assert.equal(noConsent.status, 400);
    const falseConsent = await be.call("POST", "/api/student/registration", { commitment: commitment(1), acceptNoRecoveryPolicy: false }, token);
    assert.equal(falseConsent.status, 400);
    const extra = await be.call("POST", "/api/student/registration", { commitment: commitment(1), acceptNoRecoveryPolicy: true, secret: "x" }, token);
    assert.equal(extra.status, 400, "unknown fields (e.g. a secret sent by mistake) are refused");
  });

  it("never lets two students use the same commitment", async () => {
    const be = await start();
    const t1 = await be.loginStudent("BCS-001");
    const t2 = await be.loginStudent("BCS-002");
    assert.equal((await register(t1, commitment(7))).status, 201);
    const r = await register(t2, commitment(7));
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "COMMITMENT_IN_USE");
  });

  it("allows replacing the commitment before approval, but not after", async () => {
    const be = await start();
    const token = await be.loginStudent("BCS-001");
    const admin = await be.loginAdmin();
    await register(token, commitment(1));
    const replaced = await register(token, commitment(2));
    assert.equal(replaced.status, 200);
    assert.equal(replaced.body.commitment, commitment(2));

    await be.call("POST", "/api/admin/registrations/approve", { universityIds: ["BCS-001"] }, admin);
    const locked = await register(token, commitment(3));
    assert.equal(locked.status, 409);
    assert.equal(locked.body.error.code, "REGISTRATION_LOCKED");
  });

  it("closes registration once voting opens, and reports chain outages", async () => {
    const be = await start();
    const token = await be.loginStudent("BCS-001");
    be.chain.status = "Open";
    const r = await register(token, commitment(1));
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "REGISTRATION_CLOSED");
    be.chain.status = "Setup";
    be.chain.down = true;
    assert.equal((await register(token, commitment(1))).status, 503);
  });

  it("refuses a commitment that is already in the on-chain group", async () => {
    const be = await start();
    const token = await be.loginStudent("BCS-001");
    be.chain.members.push(commitment(5));
    const r = await register(token, commitment(5));
    assert.equal(r.body.error.code, "COMMITMENT_IN_USE");
  });
});

describe("admin: approve -> batch -> on-chain -> sync", () => {
  it("runs the whole enrollment flow, verified against the chain", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    const students = ["BCS-001", "BCS-002", "BCS-003"];
    for (const [i, id] of students.entries()) await register(await be.loginStudent(id), commitment(i));

    const approved = await be.call("POST", "/api/admin/registrations/approve", { universityIds: ["BCS-001", "BCS-002", "bcs-003"] }, admin);
    assert.deepEqual(approved.body, { approved: 3, skipped: 0 });

    const batch = await be.call("POST", "/api/admin/batches", { size: 10 }, admin);
    assert.equal(batch.status, 201);
    assert.deepEqual([...batch.body.commitments].sort(), [commitment(0), commitment(1), commitment(2)].sort());
    assert.equal((await be.call("POST", "/api/admin/batches", {}, admin)).body.error.code, "NOTHING_TO_BATCH");

    // Batched registrations can no longer be rejected (the tx may be in flight).
    const reject = await be.call("POST", "/api/admin/registrations/reject", { universityIds: ["BCS-001"], reason: "x" }, admin);
    assert.equal(reject.body.rejected, 0);

    // Before the tx lands, sync changes nothing.
    assert.equal((await be.call("POST", "/api/admin/sync", undefined, admin)).body.newlyOnchain, 0);

    // Admin submits addVoters via MetaMask; it lands.
    be.chain.addVoters(batch.body.commitments);
    const sync = await be.call("POST", "/api/admin/sync", undefined, admin);
    assert.deepEqual(sync.body, { checked: 3, newlyOnchain: 3, onchainTotal: 3, chainVoterCount: 3, consistent: true });

    const me = await be.call("GET", "/api/student/me", undefined, await be.loginStudent("BCS-002"));
    assert.equal(me.body.registration.status, "onchain");
    assert.equal(me.body.canRegister, false);
    const again = await register(await be.loginStudent("BCS-002"), commitment(50));
    assert.equal(again.body.error.code, "ALREADY_REGISTERED");

    const batches = await be.call("GET", "/api/admin/batches", undefined, admin);
    assert.equal(batches.body[0].status, "confirmed");
    assert.equal(batches.body[0].size, 3);

    const list = await be.call("GET", "/api/admin/registrations?status=onchain", undefined, admin);
    assert.equal(list.body.total, 3);
    assert.equal(list.body.items[0].name, "Student One");
  });

  it("flags commitments added on-chain outside this system", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    be.chain.addVoters([commitment(99)]);
    const sync = await be.call("POST", "/api/admin/sync", undefined, admin);
    assert.equal(sync.body.consistent, false);
  });

  it("releases an abandoned batch so it can be re-issued", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    await register(await be.loginStudent("BCS-001"), commitment(1));
    await be.call("POST", "/api/admin/registrations/approve", { universityIds: ["BCS-001"] }, admin);
    const batch = await be.call("POST", "/api/admin/batches", {}, admin);

    const released = await be.call("POST", `/api/admin/batches/${batch.body.batchId}/release`, undefined, admin);
    assert.deepEqual(released.body, { released: 1 });
    const again = await be.call("POST", "/api/admin/batches", {}, admin);
    assert.equal(again.status, 201);
    assert.deepEqual(again.body.commitments, [commitment(1)]);

    // A batch that did land can't be released.
    be.chain.addVoters(again.body.commitments);
    const r = await be.call("POST", `/api/admin/batches/${again.body.batchId}/release`, undefined, admin);
    assert.equal(r.status, 409);
  });

  it("caps batch size at 250 (one addVoters transaction fits about 295 commitments)", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    const r = await be.call("POST", "/api/admin/batches", { size: 251 }, admin);
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, "INVALID_REQUEST");
  });

  it("won't create batches after voting has opened", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    await register(await be.loginStudent("BCS-001"), commitment(1));
    await be.call("POST", "/api/admin/registrations/approve", { universityIds: ["BCS-001"] }, admin);
    be.chain.status = "Open";
    assert.equal((await be.call("POST", "/api/admin/batches", {}, admin)).body.error.code, "REGISTRATION_CLOSED");
  });

  it("blocking a student rejects their pending registration and stops new ones", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    const token = await be.loginStudent("BCS-001");
    await register(token, commitment(1));
    const r = await be.call("PATCH", "/api/admin/students/BCS-001", { blocked: true }, admin);
    assert.deepEqual(r.body, { universityId: "BCS-001", blocked: true, warning: null });

    const me = await be.call("GET", "/api/student/me", undefined, token);
    assert.equal(me.body.registration.status, "rejected");
    assert.equal((await register(token, commitment(2))).body.error.code, "BLOCKED");
    // Approve skips blocked students.
    assert.deepEqual((await be.call("POST", "/api/admin/registrations/approve", { universityIds: ["BCS-001"] }, admin)).body, { approved: 0, skipped: 1 });
  });

  it("warns that an on-chain student can't be removed by blocking", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    await register(await be.loginStudent("BCS-001"), commitment(1));
    await be.call("POST", "/api/admin/registrations/approve", { universityIds: ["BCS-001"] }, admin);
    const batch = await be.call("POST", "/api/admin/batches", {}, admin);
    be.chain.addVoters(batch.body.commitments);
    await be.call("POST", "/api/admin/sync", undefined, admin);
    const r = await be.call("PATCH", "/api/admin/students/BCS-001", { blocked: true }, admin);
    assert.match(r.body.warning, /already on-chain/);
  });
});

describe("admin: transaction monitoring", () => {
  it("shows relayer job status to admins only", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    const student = await be.loginStudent("BCS-001");
    assert.equal((await be.call("GET", "/api/admin/transactions")).status, 401);
    assert.equal((await be.call("GET", "/api/admin/transactions", undefined, student)).status, 403);

    const r = await be.call("GET", "/api/admin/transactions?status=submitted&limit=5", undefined, admin);
    assert.equal(r.status, 200);
    assert.equal(r.body.counts.confirmed, 2);
    assert.equal(r.body.jobs[0].txHash, "0xabc");
    assert.deepEqual(be.relayer.lastQuery, { status: "submitted", limit: 5 });
    assert.equal((await be.call("GET", "/api/admin/transactions?status=nope", undefined, admin)).status, 400);
  });

  it("reports 503 when the relayer is down or monitoring isn't configured", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    be.relayer.down = true;
    const r = await be.call("GET", "/api/admin/transactions", undefined, admin);
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, "RELAYER_UNAVAILABLE");
    await be.close();

    const unset = await start({ noRelayer: true });
    assert.equal((await unset.call("GET", "/api/admin/transactions", undefined, await unset.loginAdmin())).status, 503);
  });
});

describe("redeploy safety", () => {
  const OLD = "0x00000000000000000000000000000000000000c0";
  const NEW = "0x00000000000000000000000000000000000000d0";

  it("binds an empty database to the configured contract", async () => {
    const be = await start();
    await ensureDeployment(be.cols, OLD);
    await ensureDeployment(be.cols, OLD); // idempotent
    assert.equal((await be.cols.meta.findOne({ _id: "deployment" }))?.contractAddress, OLD);
  });

  it("refuses to run on data from another contract until it is reset, keeping students and admins", async () => {
    const be = await start();
    await ensureDeployment(be.cols, OLD);
    await register(await be.loginStudent("BCS-001"), commitment(1));
    await be.cols.batches.insertOne({ _id: "b1", commitments: [commitment(1)], status: "pending", createdBy: "admin", createdAt: new Date() });

    await assert.rejects(ensureDeployment(be.cols, NEW), DeploymentMismatchError);

    const removed = await resetElectionData(be.cols, NEW);
    assert.equal(removed.registrations, 1);
    assert.equal(removed.batches, 1);
    await ensureDeployment(be.cols, NEW); // now accepted
    assert.equal(await be.cols.registrations.countDocuments(), 0);
    assert.equal(await be.cols.students.countDocuments(), 1, "student records kept");
    assert.equal(await be.cols.admins.countDocuments(), 1, "admin accounts kept");
  });

  it("refuses unbound data that already has registrations (from before this check existed)", async () => {
    const be = await start();
    await register(await be.loginStudent("BCS-001"), commitment(1));
    await assert.rejects(ensureDeployment(be.cols, NEW), DeploymentMismatchError);
  });
});

describe("public election data", () => {
  it("merges on-chain state with admin-edited metadata", async () => {
    const be = await start();
    const admin = await be.loginAdmin();
    const put = await be.call("PUT", "/api/admin/election-info", {
      description: "Student council election",
      votingStartsAt: "2026-12-01T17:00:00+05:00",
      candidateProfiles: { "0": { bio: "Candidate A bio" } }
    }, admin);
    assert.equal(put.status, 200);

    const r = await be.call("GET", "/api/election");
    assert.equal(r.status, 200);
    assert.equal(r.body.onchain.name, "Test Election");
    assert.equal(r.body.info.description, "Student council election");
    assert.equal(r.body.info.candidateProfiles["0"].bio, "Candidate A bio");
    assert.equal(new Date(r.body.info.votingStartsAt).toISOString(), "2026-12-01T12:00:00.000Z");
    assert.equal(r.body.info.votingEndsAt, undefined, "the end time comes from the contract only");
    assert.equal(r.body.onchain.votingEndsAt, null);
  });

  it("serves the voter group without authentication", async () => {
    const be = await start();
    be.chain.addVoters([commitment(1), commitment(2)]);
    const r = await be.call("GET", "/api/election/group");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.members, [commitment(1), commitment(2)]);
  });

  it("returns 503 when the chain is unreachable", async () => {
    const be = await start();
    be.chain.down = true;
    assert.equal((await be.call("GET", "/api/election")).status, 503);
    assert.equal((await be.call("GET", "/api/election/group")).status, 503);
  });
});
