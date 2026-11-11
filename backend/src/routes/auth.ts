import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { burnPasswordCheck, verifyPassword } from "../auth/passwords.ts";
import type { Deps } from "../deps.ts";
import { HttpError, errorBody, parse } from "../http.ts";
import { universityIdSchema } from "../validation.ts";

const studentLogin = z.object({ universityId: universityIdSchema, password: z.string().min(1).max(128) }).strict();
const adminLogin = z.object({ username: z.string().trim().min(1).max(64), password: z.string().min(1).max(128) }).strict();

export interface LoginLimits { perIpPer15Min: number; perAccountPer15Min: number }

export function authRoutes({ cols, university, tokens, log }: Deps, limits: LoginLimits) {
  const r = Router();
  const tooMany = (_req: unknown, res: { status(n: number): { json(b: unknown): void } }) => res.status(429).json(errorBody("RATE_LIMITED"));

  const perIp = rateLimit({ windowMs: 15 * 60_000, limit: limits.perIpPer15Min, standardHeaders: "draft-8", legacyHeaders: false, handler: tooMany });
  // Per-account limit slows password guessing against one student from many IPs.
  const perAccount = (field: string) =>
    rateLimit({
      windowMs: 15 * 60_000,
      limit: limits.perAccountPer15Min,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      keyGenerator: (req) => `acct:${String(req.body?.[field] ?? "").trim().toUpperCase().slice(0, 64)}`,
      handler: tooMany
    });

  r.post("/student/login", perIp, perAccount("universityId"), async (req, res) => {
    const body = parse(studentLogin, req.body);
    const student = await university.authenticate(body.universityId, body.password);
    if (!student) throw new HttpError(401, "INVALID_CREDENTIALS");

    // Cache the university's view of the student. No password and no login timestamps are stored:
    // login times could otherwise be lined up with when votes appear on-chain.
    await cols.students.updateOne(
      { _id: student.universityId },
      { $set: { name: student.name, program: student.program, eligible: student.eligible }, $setOnInsert: { blocked: false } },
      { upsert: true }
    );

    res.json({
      token: await tokens.issue(student.universityId, "student"),
      expiresIn: tokens.expiresInSeconds("student"),
      student: { universityId: student.universityId, name: student.name, program: student.program, eligible: student.eligible }
    });
  });

  r.post("/admin/login", perIp, perAccount("username"), async (req, res) => {
    const body = parse(adminLogin, req.body);
    const admin = await cols.admins.findOne({ _id: body.username });
    const ok = admin ? await verifyPassword(body.password, admin.passwordHash) : (await burnPasswordCheck(body.password), false);
    if (!ok) throw new HttpError(401, "INVALID_CREDENTIALS");
    log.info("admin signed in", { admin: body.username });
    res.json({ token: await tokens.issue(admin!._id, "admin"), expiresIn: tokens.expiresInSeconds("admin"), admin: { username: admin!._id } });
  });

  return r;
}
