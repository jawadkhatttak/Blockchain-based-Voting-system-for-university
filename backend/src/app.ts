import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import type { Deps } from "./deps.ts";
import { HttpError, errorBody } from "./http.ts";
import { describeError } from "./logger.ts";
import { adminRoutes } from "./routes/admin.ts";
import { authRoutes, type LoginLimits } from "./routes/auth.ts";
import { electionRoutes } from "./routes/election.ts";
import { studentRoutes } from "./routes/student.ts";

export interface AppOptions {
  corsOrigins: string[];
  trustProxy: boolean | number;
  requestsPerMinute: number;
  login: LoginLimits;
}

export function createApp(deps: Deps, opts: AppOptions) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", opts.trustProxy);
  app.use(helmet());
  app.use(cors({ origin: opts.corsOrigins, methods: ["GET", "POST", "PUT", "PATCH"], allowedHeaders: ["Content-Type", "Authorization"] }));
  app.use(express.json({ limit: "32kb" }));
  app.use(
    "/api",
    rateLimit({
      windowMs: 60_000,
      limit: opts.requestsPerMinute,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (_req, res) => void res.status(429).json(errorBody("RATE_LIMITED"))
    })
  );

  app.get("/health", (_req, res) => void res.json({ ok: true }));
  app.use("/api/auth", authRoutes(deps, opts.login));
  app.use("/api/student", studentRoutes(deps));
  app.use("/api/election", electionRoutes(deps));
  app.use("/api/admin", adminRoutes(deps));
  app.use((_req, res) => void res.status(404).json(errorBody("NOT_FOUND")));

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) return void res.status(err.status).json(errorBody(err.code, err.details));
    const type = (err as { type?: string }).type;
    if (type === "entity.parse.failed") return void res.status(400).json(errorBody("INVALID_REQUEST"));
    if (type === "entity.too.large") return void res.status(413).json(errorBody("PAYLOAD_TOO_LARGE"));
    deps.log.error("unhandled request error", { reason: describeError(err) });
    res.status(500).json(errorBody("INTERNAL_ERROR"));
  };
  app.use(onError);
  return app;
}
