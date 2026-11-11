/** Shared HTTP error helpers. */
export type ErrorCode =
  | "INVALID_REQUEST"
  | "PAYLOAD_TOO_LARGE"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "INVALID_CREDENTIALS"
  | "NOT_ELIGIBLE"
  | "BLOCKED"
  | "REGISTRATION_CLOSED"
  | "ALREADY_REGISTERED"
  | "REGISTRATION_LOCKED"
  | "COMMITMENT_IN_USE"
  | "NOTHING_TO_BATCH"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "CHAIN_UNAVAILABLE"
  | "RELAYER_UNAVAILABLE"
  | "INTERNAL_ERROR";

const MESSAGES: Record<ErrorCode, string> = {
  INVALID_REQUEST: "The request is not valid.",
  PAYLOAD_TOO_LARGE: "The request body is too large.",
  UNAUTHENTICATED: "Please sign in.",
  FORBIDDEN: "You are not allowed to do that.",
  INVALID_CREDENTIALS: "University ID or password is incorrect.",
  NOT_ELIGIBLE: "You are not eligible to vote in this election.",
  BLOCKED: "Your voting registration has been blocked by an administrator.",
  REGISTRATION_CLOSED: "Voter registration is closed.",
  ALREADY_REGISTERED: "You are already registered on the blockchain for this election.",
  REGISTRATION_LOCKED: "Your registration has been approved and can no longer be changed.",
  COMMITMENT_IN_USE: "This identity commitment is already registered.",
  NOTHING_TO_BATCH: "There are no approved registrations waiting to be added.",
  NOT_FOUND: "Not found.",
  CONFLICT: "The request conflicts with the current state.",
  RATE_LIMITED: "Too many requests. Please wait and try again.",
  CHAIN_UNAVAILABLE: "Could not read the blockchain. Please try again shortly.",
  RELAYER_UNAVAILABLE: "Could not read transaction status from the relayer. Check that it is running and that RELAYER_MONITOR_TOKEN matches in both services.",
  INTERNAL_ERROR: "Unexpected error."
};

export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: unknown;
  constructor(status: number, code: ErrorCode, details?: unknown) {
    super(MESSAGES[code]);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function errorBody(code: ErrorCode, details?: unknown) {
  return { error: { code, message: MESSAGES[code], ...(details === undefined ? {} : { details }) } };
}

/** Parses with a zod schema or throws a 400 with field-level details. */
export function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new HttpError(400, "INVALID_REQUEST", r.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message })));
  }
  return r.data;
}
