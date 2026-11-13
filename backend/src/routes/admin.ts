import { randomInt, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { requireRole, session } from "../auth/tokens.ts";
import type { RegistrationStatus } from "../db.ts";
import type { Deps } from "../deps.ts";
import { HttpError, parse } from "../http.ts";
import { describeError } from "../logger.ts";
import { normalizeUniversityId } from "../university/provider.ts";
import { universityIdListSchema, universityIdSchema } from "../validation.ts";
import { electionInfoView } from "./election.ts";

const STATUSES = ["submitted", "rejected", "approved", "onchain"] as const;

const listQuery = z.object({
  status: z.enum(STATUSES).optional(),
  search: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  skip: z.coerce.number().int().min(0).default(0)
});
const idsBody = z.object({ universityIds: universityIdListSchema }).strict();
const rejectBody = z.object({ universityIds: universityIdListSchema, reason: z.string().trim().min(1).max(200) }).strict();
// One addVoters transaction fits about 295 commitments under the 2^24 per-transaction gas cap
// (measured on the Osaka hardfork), so batches are capped at 250 to leave a safety margin.
const MAX_BATCH = 250;
const batchBody = z.object({ size: z.number().int().min(1).max(MAX_BATCH).default(100) }).strict();
const blockBody = z.object({ blocked: z.boolean() }).strict();
const transactionsQuery = z.object({
  status: z.enum(["queued", "submitted", "confirmed", "failed"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100)
});
const isoDate = z.iso.datetime({ offset: true }).transform((s) => new Date(s)).nullable();
const infoBody = z
  .object({
    description: z.string().max(5000),
    registrationDeadline: isoDate,
    votingStartsAt: isoDate,
    candidateProfiles: z.record(z.string().regex(/^\d{1,4}$/), z.object({ bio: z.string().max(2000) }).strict())
  })
  .partial()
  .strict();

/** Unbiased in-place Fisher–Yates shuffle with a CSPRNG. */
function shuffle<T>(xs: T[]): T[] {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [xs[i], xs[j]] = [xs[j], xs[i]];
  }
  return xs;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function adminRoutes(deps: Deps) {
  const { cols, chain, tokens, log, relayer } = deps;
  const r = Router();
  r.use(requireRole(tokens, "admin"));

  const readChain = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      log.warn("chain read failed", { reason: describeError(err) });
      throw new HttpError(503, "CHAIN_UNAVAILABLE");
    }
  };

  /**
   * Marks batched registrations as on-chain when the Semaphore group really contains them.
   * The chain is the source of truth: the admin's word (or MetaMask's) is never taken for it.
   */
  async function sync() {
    const pending = await cols.registrations.find({ status: "approved", batchId: { $ne: null } }).toArray();
    const present = await readChain(() => chain.hasMembers(pending.map((p) => p.commitment)));
    const confirmed = pending.filter((_, i) => present[i]).map((p) => p._id);
    if (confirmed.length) {
      await cols.registrations.updateMany({ _id: { $in: confirmed }, status: "approved" }, { $set: { status: "onchain", onchainAt: new Date() } });
    }
    // A batch is confirmed once none of its registrations is still waiting.
    for (const batch of await cols.batches.find({ status: "pending" }).toArray()) {
      const waiting = await cols.registrations.countDocuments({ batchId: batch._id, status: "approved" });
      if (waiting === 0) await cols.batches.updateOne({ _id: batch._id }, { $set: { status: "confirmed" } });
    }
    const snapshot = await readChain(() => chain.snapshot());
    const onchainTotal = await cols.registrations.countDocuments({ status: "onchain" });
    return {
      checked: pending.length,
      newlyOnchain: confirmed.length,
      onchainTotal,
      chainVoterCount: Number(snapshot.voterCount),
      // false means the group contains commitments this system didn't hand out: investigate.
      consistent: Number(snapshot.voterCount) === onchainTotal
    };
  }

  r.get("/overview", async (_req, res) => {
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<RegistrationStatus, number>;
    for (const row of await cols.registrations.aggregate<{ _id: RegistrationStatus; n: number }>([{ $group: { _id: "$status", n: { $sum: 1 } } }]).toArray()) {
      counts[row._id] = row.n;
    }
    const awaitingBatch = await cols.registrations.countDocuments({ status: "approved", batchId: null });
    const pendingBatches = await cols.batches.countDocuments({ status: "pending" });
    const students = await cols.students.countDocuments();
    let onchain = null;
    try {
      onchain = await chain.snapshot();
    } catch {}
    res.json({ registrations: counts, awaitingBatch, pendingBatches, students, onchain });
  });

  r.get("/registrations", async (req, res) => {
    const q = parse(listQuery, req.query);
    const match: Record<string, unknown> = {};
    if (q.status) match.status = q.status;
    if (q.search) match._id = { $regex: escapeRegex(q.search.toUpperCase()) };
    const [total, items] = await Promise.all([
      cols.registrations.countDocuments(match),
      cols.registrations
        .aggregate([
          { $match: match },
          { $sort: { submittedAt: 1 } },
          { $skip: q.skip },
          { $limit: q.limit },
          { $lookup: { from: "students", localField: "_id", foreignField: "_id", as: "student" } },
          { $unwind: { path: "$student", preserveNullAndEmptyArrays: true } },
          {
            $project: {
              _id: 0, universityId: "$_id", name: "$student.name", program: "$student.program",
              eligible: "$student.eligible", blocked: "$student.blocked", status: 1, commitment: 1,
              batchId: 1, rejectionReason: 1, submittedAt: 1, decidedAt: 1, onchainAt: 1
            }
          }
        ])
        .toArray()
    ]);
    res.json({ total, items });
  });

  r.post("/registrations/approve", async (req, res) => {
    const ids = parse(idsBody, req.body).universityIds.map(normalizeUniversityId);
    const allowed = (await cols.students.find({ _id: { $in: ids }, eligible: true, blocked: false }, { projection: { _id: 1 } }).toArray()).map((s) => s._id);
    const result = await cols.registrations.updateMany(
      { _id: { $in: allowed }, status: "submitted" },
      { $set: { status: "approved", decidedAt: new Date(), rejectionReason: null } }
    );
    log.info("registrations approved", { admin: session(res).sub, count: result.modifiedCount });
    res.json({ approved: result.modifiedCount, skipped: ids.length - result.modifiedCount });
  });

  r.post("/registrations/reject", async (req, res) => {
    const body = parse(rejectBody, req.body);
    const ids = body.universityIds.map(normalizeUniversityId);
    // Batched registrations may already be in a pending on-chain transaction: they can't be rejected.
    const result = await cols.registrations.updateMany(
      { _id: { $in: ids }, status: { $in: ["submitted", "approved"] }, batchId: null },
      { $set: { status: "rejected", rejectionReason: body.reason, decidedAt: new Date() } }
    );
    log.info("registrations rejected", { admin: session(res).sub, count: result.modifiedCount });
    res.json({ rejected: result.modifiedCount, skipped: ids.length - result.modifiedCount });
  });

  /**
   * Hands the admin a shuffled batch of approved commitments to submit with
   * AnonymousVoting.addVoters(commitments) from their MetaMask wallet. Then call POST /sync.
   */
  r.post("/batches", async (req, res) => {
    const { size } = parse(batchBody, req.body ?? {});
    const snapshot = await readChain(() => chain.snapshot());
    if (snapshot.status !== "Setup") throw new HttpError(409, "REGISTRATION_CLOSED");

    const candidates = await cols.registrations.find({ status: "approved", batchId: null }).sort({ decidedAt: 1 }).limit(size).toArray();
    // Skip any that are somehow already in the group: a duplicate would revert the whole batch.
    const present = await readChain(() => chain.hasMembers(candidates.map((c) => c.commitment)));
    const already = candidates.filter((_, i) => present[i]).map((c) => c._id);
    if (already.length) await cols.registrations.updateMany({ _id: { $in: already } }, { $set: { status: "onchain", onchainAt: new Date() } });
    const ids = candidates.filter((_, i) => !present[i]).map((c) => c._id);
    if (!ids.length) throw new HttpError(409, "NOTHING_TO_BATCH");

    const batchId = randomUUID();
    await cols.registrations.updateMany({ _id: { $in: ids }, status: "approved", batchId: null }, { $set: { batchId } });
    // Re-read: a concurrent batch request may have claimed some of them first.
    const claimed = await cols.registrations.find({ batchId }, { projection: { commitment: 1 } }).toArray();
    if (!claimed.length) throw new HttpError(409, "NOTHING_TO_BATCH");

    const commitments = shuffle(claimed.map((c) => c.commitment));
    await cols.batches.insertOne({ _id: batchId, commitments, status: "pending", createdBy: session(res).sub, createdAt: new Date() });
    log.info("batch created", { admin: session(res).sub, batchId, size: commitments.length });
    res.status(201).json({ batchId, contractAddress: snapshot.contractAddress, commitments });
  });

  r.get("/batches", async (_req, res) => {
    const batches = await cols.batches.find({}, { projection: { commitments: 0 } }).sort({ createdAt: -1 }).limit(200).toArray();
    const sizes = await cols.batches.aggregate<{ _id: string; size: number }>([{ $project: { size: { $size: "$commitments" } } }]).toArray();
    const sizeOf = new Map(sizes.map((s) => [s._id, s.size]));
    res.json(batches.map((b) => ({ batchId: b._id, status: b.status, size: sizeOf.get(b._id) ?? 0, createdBy: b.createdBy, createdAt: b.createdAt })));
  });

  r.get("/batches/:id", async (req, res) => {
    const batch = await cols.batches.findOne({ _id: String(req.params.id) });
    if (!batch) throw new HttpError(404, "NOT_FOUND");
    res.json({ batchId: batch._id, status: batch.status, commitments: batch.commitments, createdAt: batch.createdAt });
  });

  /** Gives back a batch whose transaction was abandoned (e.g. rejected in MetaMask). */
  r.post("/batches/:id/release", async (req, res) => {
    const batch = await cols.batches.findOne({ _id: String(req.params.id) });
    if (!batch) throw new HttpError(404, "NOT_FOUND");
    if (batch.status !== "pending") throw new HttpError(409, "CONFLICT");
    await sync(); // make sure nothing from it actually landed
    const still = await cols.batches.findOne({ _id: batch._id });
    if (still?.status !== "pending") throw new HttpError(409, "CONFLICT", "the batch is already on-chain");
    const result = await cols.registrations.updateMany({ batchId: batch._id, status: "approved" }, { $set: { batchId: null } });
    await cols.batches.updateOne({ _id: batch._id }, { $set: { status: "released" } });
    log.info("batch released", { admin: session(res).sub, batchId: batch._id });
    res.json({ released: result.modifiedCount });
  });

  r.post("/sync", async (_req, res) => {
    res.json(await sync());
  });

  /** Status of submitted votes, from the relayer. No student data or timestamps by design. */
  r.get("/transactions", async (req, res) => {
    const q = parse(transactionsQuery, req.query);
    if (!relayer) throw new HttpError(503, "RELAYER_UNAVAILABLE");
    try {
      res.json(await relayer.jobs(q));
    } catch (err) {
      log.warn("relayer monitor read failed", { reason: describeError(err) });
      throw new HttpError(503, "RELAYER_UNAVAILABLE");
    }
  });

  r.get("/students", async (req, res) => {
    const q = parse(listQuery.omit({ status: true }), req.query);
    const filter = q.search
      ? { $or: [{ _id: { $regex: escapeRegex(q.search.toUpperCase()) } }, { name: { $regex: escapeRegex(q.search), $options: "i" } }] }
      : {};
    const [total, items] = await Promise.all([
      cols.students.countDocuments(filter),
      cols.students.find(filter).sort({ _id: 1 }).skip(q.skip).limit(q.limit).toArray()
    ]);
    res.json({ total, items: items.map((s) => ({ universityId: s._id, name: s.name, program: s.program, eligible: s.eligible, blocked: s.blocked })) });
  });

  r.patch("/students/:id", async (req, res) => {
    const id = normalizeUniversityId(parse(universityIdSchema, req.params.id));
    const { blocked } = parse(blockBody, req.body);
    const result = await cols.students.updateOne({ _id: id }, { $set: { blocked } });
    if (result.matchedCount === 0) throw new HttpError(404, "NOT_FOUND");

    let warning: string | null = null;
    if (blocked) {
      await cols.registrations.updateOne(
        { _id: id, status: { $in: ["submitted", "approved"] }, batchId: null },
        { $set: { status: "rejected", rejectionReason: "Blocked by an administrator", decidedAt: new Date() } }
      );
      const reg = await cols.registrations.findOne({ _id: id });
      if (reg?.status === "onchain" || reg?.batchId) {
        warning = "This student's commitment is already on-chain (or in a pending batch). The contract has no member removal, so they can still vote.";
      }
    }
    log.info("student block updated", { admin: session(res).sub, blocked });
    res.json({ universityId: id, blocked, warning });
  });

  r.put("/election-info", async (req, res) => {
    const body = parse(infoBody, req.body);
    await cols.electionInfo.updateOne(
      { _id: "current" },
      {
        $set: { ...body, updatedAt: new Date() },
        $setOnInsert: {
          ...(body.description === undefined ? { description: "" } : {}),
          ...(body.registrationDeadline === undefined ? { registrationDeadline: null } : {}),
          ...(body.votingStartsAt === undefined ? { votingStartsAt: null } : {}),
          ...(body.candidateProfiles === undefined ? { candidateProfiles: {} } : {})
        }
      },
      { upsert: true }
    );
    res.json(electionInfoView(await cols.electionInfo.findOne({ _id: "current" })));
  });

  return r;
}
