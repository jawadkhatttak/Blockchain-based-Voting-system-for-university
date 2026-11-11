import { Router } from "express";
import type { ElectionInfoDoc } from "../db.ts";
import type { Deps } from "../deps.ts";
import { HttpError } from "../http.ts";
import { describeError } from "../logger.ts";

export function electionInfoView(info: ElectionInfoDoc | null) {
  return {
    description: info?.description ?? "",
    registrationDeadline: info?.registrationDeadline ?? null,
    votingStartsAt: info?.votingStartsAt ?? null,
    candidateProfiles: info?.candidateProfiles ?? {}
  };
}

/**
 * Public, unauthenticated election data. Everything here is either on-chain already or
 * published metadata, so it can be fetched without a session (and the voting page should
 * fetch it without one, to keep it unlinkable from the student's login).
 */
export function electionRoutes({ cols, chain, log }: Deps) {
  const r = Router();

  r.get("/", async (_req, res) => {
    const info = await cols.electionInfo.findOne({ _id: "current" });
    let onchain;
    try {
      onchain = await chain.snapshot();
    } catch (err) {
      log.warn("chain read failed", { reason: describeError(err) });
      throw new HttpError(503, "CHAIN_UNAVAILABLE");
    }
    // no-cache: admin edits and status changes must show up immediately (chain reads are cached server-side).
    res.set("Cache-Control", "no-cache").json({ onchain, info: electionInfoView(info) });
  });

  /** Members of the eligible-voter group in tree order, verified against the on-chain root. */
  r.get("/group", async (_req, res) => {
    try {
      res.set("Cache-Control", "public, max-age=10").json(await chain.group());
    } catch (err) {
      log.warn("group read failed", { reason: describeError(err) });
      throw new HttpError(503, "CHAIN_UNAVAILABLE");
    }
  });

  return r;
}
