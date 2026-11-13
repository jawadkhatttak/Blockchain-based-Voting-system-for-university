import { SignJWT, jwtVerify } from "jose";
import type { NextFunction, Request, Response } from "express";
import { HttpError } from "../http.ts";

export type Role = "student" | "admin";
export interface Session { sub: string; role: Role }

const ISSUER = "uni-voting-backend";

/**
 * Short-lived HS256 bearer tokens. Bearer (not cookies) because the frontend runs on another origin,
 * and it avoids CSRF entirely. The frontend keeps the token in sessionStorage, which is cleared
 * when the tab closes.
 *
 * The relayer never sees these tokens: a vote is sent without any session attached.
 */
export class TokenService {
  readonly #key: Uint8Array;
  readonly #minutes: Record<Role, number>;

  constructor(secret: string, minutes: Record<Role, number>) {
    this.#key = new TextEncoder().encode(secret);
    this.#minutes = minutes;
  }

  issue(sub: string, role: Role): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(sub)
      .setIssuer(ISSUER)
      .setAudience(role)
      .setIssuedAt()
      .setExpirationTime(`${this.#minutes[role]}m`)
      .sign(this.#key);
  }

  async verify(token: string, role: Role): Promise<Session | null> {
    try {
      const { payload } = await jwtVerify(token, this.#key, { issuer: ISSUER, audience: role, algorithms: ["HS256"] });
      return typeof payload.sub === "string" ? { sub: payload.sub, role } : null;
    } catch {
      return null;
    }
  }

  expiresInSeconds(role: Role): number {
    return this.#minutes[role] * 60;
  }
}

/** Middleware: requires a valid token for `role`; puts the session on res.locals.session. */
export function requireRole(tokens: TokenService, role: Role) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const header = req.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) throw new HttpError(401, "UNAUTHENTICATED");
    const session = await tokens.verify(token, role);
    if (!session) {
      // A valid token for the other role means "wrong role", anything else means "sign in".
      const other = await tokens.verify(token, role === "admin" ? "student" : "admin");
      throw new HttpError(other ? 403 : 401, other ? "FORBIDDEN" : "UNAUTHENTICATED");
    }
    res.locals.session = session;
    next();
  };
}

export function session(res: Response): Session {
  return res.locals.session as Session;
}
