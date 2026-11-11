import { randomUUID, timingSafeEqual } from "node:crypto";
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { z } from "zod";
import type { ChainClient } from "./chain.ts";
import { HTTP_STATUS, errorBody } from "./errors.ts";
import { describeError, type Logger } from "./logger.ts";
import { toStored, voteRequestSchema } from "./proof.ts";
import { publicView, type JobStore, type VoteJob } from "./store/types.ts";

export interface HealthState {
  /** False when the RPC is unreachable or the relayer wallet is below the minimum balance. */
  acceptingVotes: boolean;
  rpcReachable: boolean;
  fundsLow: boolean;
  chainId: string | null;
  lastCheckedAt: string | null;
}

export interface AppDeps {
  chain: ChainClient;
  store: JobStore;
  submitter: { schedule(jobId: string): void };
  health: () => HealthState;
  log: Logger;
  corsOrigins: string[];
  trustProxy: boolean | number;
  postsPerMinute: number;
  readsPerMinute: number;
  /** Shared secret for GET /api/admin/jobs. null disables that endpoint. */
  monitorToken: string | null;
}

/** A job still unfinished after this long is flagged for the administrator. */
const STUCK_AFTER_MS = 10 * 60_000;

const jobsQuery = z.object({
  status: z.enum(["queued", "submitted", "confirmed", "failed"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100)
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createApp(deps: AppDeps) {
  const { chain, store, submitter, health, log } = deps;
  const app = express();

  app.disable("x-powered-by");
  // Needed behind a reverse proxy so rate limiting sees the client, not the proxy.
  app.set("trust proxy", deps.trustProxy);
  app.use(helmet());
  app.use(cors({ origin: deps.corsOrigins, methods: ["GET", "POST"] }));
  app.use(express.json({ limit: "8kb" }));

  // IP addresses live only in the limiter's in-memory counters; they are never logged or stored.
  const limiter = (limit: number) =>
    rateLimit({
      windowMs: 60_000,
      limit,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (_req, res) => void res.status(429).json(errorBody("RATE_LIMITED"))
    });

  app.get("/health", (_req, res) => {
    const h = health();
    res.status(h.acceptingVotes ? 200 : 503).json(h);
  });

  app.post("/api/votes", limiter(deps.postsPerMinute), async (req, res) => {
    const parsed = voteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      return void res.status(400).json(errorBody("INVALID_REQUEST", details));
    }
    const proof = parsed.data.proof;
    const nullifier = proof.nullifier.toString();

    // Idempotency: a retry of an in-flight or finished submission returns the original job,
    // flagged `existing` so clients can tell "your earlier vote" apart from "this vote".
    const existing = await store.findByNullifier(nullifier);
    if (existing && existing.status !== "failed") return void res.status(200).json({ ...publicView(existing), existing: true });

    if (!health().acceptingVotes) return void res.status(503).json(errorBody("RELAYER_UNAVAILABLE"));

    // Dry-run against the contract so we don't queue (or pay for) a vote it will reject.
    // This is a convenience; the contract still enforces every rule when the tx is mined.
    let sim;
    try {
      sim = await chain.simulateVote(proof);
    } catch (err) {
      log.warn("vote simulation failed", { reason: describeError(err) });
      return void res.status(503).json(errorBody("RELAYER_UNAVAILABLE"));
    }
    if (!sim.ok) return void res.status(HTTP_STATUS[sim.code]).json(errorBody(sim.code));

    const now = new Date();
    const job: VoteJob = {
      id: randomUUID(),
      nullifier,
      status: "queued",
      proof: toStored(proof),
      txHash: null,
      blockNumber: null,
      error: null,
      attempts: 0,
      createdAt: now,
      updatedAt: now
    };
    const result = await store.insertIfAbsent(job);
    if (!result.inserted) return void res.status(200).json({ ...publicView(result.existing), existing: true });

    submitter.schedule(job.id);
    log.info("vote accepted", { jobId: job.id });
    res.status(202).location(`/api/votes/${job.id}`).json(publicView(job));
  });

  app.get("/api/votes/:id", limiter(deps.readsPerMinute), async (req, res) => {
    const id = req.params.id;
    const job = typeof id === "string" && UUID.test(id) ? await store.get(id) : null;
    if (!job) return void res.status(404).json(errorBody("NOT_FOUND"));
    res.json(publicView(job));
  });

  /**
   * Job status for the admin Transactions page, called server-to-server by the backend.
   * Exact times are left out on purpose: they could be matched against login records.
   */
  const monitorKey = deps.monitorToken ? Buffer.from(deps.monitorToken) : null;
  app.get("/api/admin/jobs", limiter(deps.readsPerMinute), async (req, res) => {
    const given = Buffer.from((req.get("authorization") ?? "").replace(/^Bearer /, ""));
    if (!monitorKey || given.length !== monitorKey.length || !timingSafeEqual(given, monitorKey)) {
      return void res.status(401).json(errorBody("UNAUTHORIZED"));
    }
    const query = jobsQuery.safeParse(req.query);
    if (!query.success) return void res.status(400).json(errorBody("INVALID_REQUEST"));

    const [counts, jobs] = await Promise.all([store.counts(), store.list(query.data)]);
    const now = Date.now();
    res.json({
      counts,
      jobs: jobs.map((j) => ({
        ...publicView(j),
        attempts: j.attempts,
        stuck: (j.status === "queued" || j.status === "submitted") && now - j.createdAt.getTime() > STUCK_AFTER_MS
      }))
    });
  });

  app.use((_req, res) => void res.status(404).json(errorBody("NOT_FOUND")));

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const type = (err as { type?: string }).type;
    if (type === "entity.parse.failed") return void res.status(400).json(errorBody("INVALID_REQUEST"));
    if (type === "entity.too.large") return void res.status(413).json(errorBody("PAYLOAD_TOO_LARGE"));
    log.error("unhandled request error", { reason: describeError(err) });
    res.status(500).json(errorBody("INTERNAL_ERROR"));
  };
  app.use(onError);

  return app;
}
