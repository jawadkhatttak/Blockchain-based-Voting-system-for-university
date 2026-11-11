import { Router } from "express";
import { z } from "zod";
import { requireRole, session } from "../auth/tokens.ts";
import type { ElectionStatus } from "../chain.ts";
import type { RegistrationDoc } from "../db.ts";
import { isDuplicateKey, type Deps } from "../deps.ts";
import { HttpError, parse } from "../http.ts";
import { describeError } from "../logger.ts";
import { commitmentSchema } from "../validation.ts";

const registrationBody = z
  .object({
    commitment: commitmentSchema,
    /** The student must explicitly accept: lost identity secret = no vote, no recovery. */
    acceptNoRecoveryPolicy: z.literal(true, { error: "you must accept the no-recovery policy" })
  })
  .strict();

const REPLACEABLE = ["submitted", "rejected"] as const;

export function registrationView(reg: RegistrationDoc) {
  return {
    status: reg.status,
    commitment: reg.commitment,
    submittedAt: reg.submittedAt,
    rejectionReason: reg.rejectionReason,
    onchainAt: reg.onchainAt
  };
}

export function studentRoutes(deps: Deps) {
  const { cols, university, chain, tokens, log } = deps;
  const r = Router();
  r.use(requireRole(tokens, "student"));

  async function electionStatus(): Promise<ElectionStatus> {
    try {
      return (await chain.snapshot()).status;
    } catch (err) {
      log.warn("chain read failed", { reason: describeError(err) });
      throw new HttpError(503, "CHAIN_UNAVAILABLE");
    }
  }

  r.get("/me", async (_req, res) => {
    const id = session(res).sub;
    const student = await cols.students.findOne({ _id: id });
    if (!student) throw new HttpError(401, "UNAUTHENTICATED");
    const reg = await cols.registrations.findOne({ _id: id });
    let status: ElectionStatus | null = null;
    try {
      status = (await chain.snapshot()).status;
    } catch {}

    res.json({
      student: { universityId: student._id, name: student.name, program: student.program, eligible: student.eligible, blocked: student.blocked },
      registration: reg ? registrationView(reg) : null,
      electionStatus: status,
      canRegister:
        student.eligible && !student.blocked && status === "Setup" &&
        (!reg || ((REPLACEABLE as readonly string[]).includes(reg.status) && reg.batchId === null))
    });
  });

  /**
   * Registers (or, before approval, replaces) the student's identity commitment.
   * Only the public commitment is ever sent here; the identity secret stays in the browser.
   */
  r.post("/registration", async (req, res) => {
    const id = session(res).sub;
    const body = parse(registrationBody, req.body);

    // Re-check eligibility with the university at the moment of registration.
    const uni = await university.lookup(id);
    if (uni) await cols.students.updateOne({ _id: id }, { $set: { eligible: uni.eligible, name: uni.name, program: uni.program } });
    const student = await cols.students.findOne({ _id: id });
    if (!uni || !uni.eligible || !student) throw new HttpError(403, "NOT_ELIGIBLE");
    if (student.blocked) throw new HttpError(403, "BLOCKED");

    if ((await electionStatus()) !== "Setup") throw new HttpError(409, "REGISTRATION_CLOSED");

    const existing = await cols.registrations.findOne({ _id: id });
    if (existing?.status === "onchain") throw new HttpError(409, "ALREADY_REGISTERED");
    if (existing && (existing.status === "approved" || existing.batchId !== null)) throw new HttpError(409, "REGISTRATION_LOCKED");
    if (existing?.status === "submitted" && existing.commitment === body.commitment) {
      return void res.status(200).json(registrationView(existing)); // idempotent retry
    }

    // A commitment that is already in the on-chain group (e.g. added outside this system) can't be reused.
    try {
      if ((await chain.hasMembers([body.commitment]))[0]) throw new HttpError(409, "COMMITMENT_IN_USE");
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(503, "CHAIN_UNAVAILABLE");
    }

    const now = new Date();
    const fields = {
      commitment: body.commitment,
      status: "submitted" as const,
      batchId: null,
      rejectionReason: null,
      acceptedNoRecoveryPolicyAt: now,
      submittedAt: now,
      decidedAt: null,
      onchainAt: null
    };

    try {
      if (existing) {
        // Conditional update: loses cleanly if an admin approved/batched it in the meantime.
        const result = await cols.registrations.updateOne(
          { _id: id, status: { $in: [...REPLACEABLE] }, batchId: null },
          { $set: fields }
        );
        if (result.matchedCount === 0) throw new HttpError(409, "REGISTRATION_LOCKED");
      } else {
        await cols.registrations.insertOne({ _id: id, ...fields });
      }
    } catch (err) {
      if (isDuplicateKey(err, "commitment")) throw new HttpError(409, "COMMITMENT_IN_USE");
      if (isDuplicateKey(err)) throw new HttpError(409, "CONFLICT");
      throw err;
    }

    const saved = (await cols.registrations.findOne({ _id: id }))!;
    res.status(existing ? 200 : 201).json(registrationView(saved));
  });

  return r;
}
