/**
 * Error codes the relayer returns to clients. The contract decides validity; these codes just
 * translate its custom errors into something the frontend can show.
 */
export type RejectCode =
  | "ELECTION_NOT_OPEN"
  | "VOTING_ENDED"
  | "WRONG_ELECTION"
  | "INVALID_CANDIDATE"
  | "INVALID_PROOF"
  | "NOT_ELIGIBLE"
  | "ALREADY_VOTED"
  | "REJECTED";

export type FailureCode = RejectCode | "GAS_LIMIT_EXCEEDED" | "TX_REVERTED" | "TX_TIMEOUT" | "RELAY_ERROR";

export type ApiErrorCode =
  | FailureCode
  | "INVALID_REQUEST"
  | "PAYLOAD_TOO_LARGE"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "UNAUTHORIZED"
  | "RELAYER_UNAVAILABLE"
  | "INTERNAL_ERROR";

/** Contract / Semaphore custom error name -> client code. */
const REVERT_TO_CODE: Record<string, RejectCode> = {
  InvalidStatus: "ELECTION_NOT_OPEN",
  VotingEnded: "VOTING_ENDED",
  WrongScope: "WRONG_ELECTION",
  InvalidCandidate: "INVALID_CANDIDATE",
  Semaphore__InvalidProof: "INVALID_PROOF",
  Semaphore__MerkleTreeDepthIsNotSupported: "INVALID_PROOF",
  Semaphore__MerkleTreeRootIsNotPartOfTheGroup: "NOT_ELIGIBLE",
  Semaphore__MerkleTreeRootIsExpired: "NOT_ELIGIBLE",
  Semaphore__GroupHasNoMembers: "NOT_ELIGIBLE",
  Semaphore__YouAreUsingTheSameNullifierTwice: "ALREADY_VOTED"
};

export function codeForRevert(errorName: string | null | undefined): RejectCode {
  return (errorName && REVERT_TO_CODE[errorName]) || "REJECTED";
}

export const MESSAGES: Record<ApiErrorCode, string> = {
  ELECTION_NOT_OPEN: "Voting is not open.",
  VOTING_ENDED: "Voting has ended.",
  WRONG_ELECTION: "This proof was made for a different election.",
  INVALID_CANDIDATE: "That candidate does not exist.",
  INVALID_PROOF: "The vote proof is invalid.",
  NOT_ELIGIBLE: "This identity is not in the eligible voter group.",
  ALREADY_VOTED: "A vote from this identity has already been recorded.",
  REJECTED: "The voting contract rejected this vote.",
  GAS_LIMIT_EXCEEDED: "The vote needs more gas than the relayer allows.",
  TX_REVERTED: "The vote transaction was reverted on-chain.",
  TX_TIMEOUT: "The vote transaction was not confirmed in time.",
  RELAY_ERROR: "The relayer could not submit the vote. Please try again.",
  INVALID_REQUEST: "The request body is not a valid vote.",
  PAYLOAD_TOO_LARGE: "The request body is too large.",
  NOT_FOUND: "Not found.",
  RATE_LIMITED: "Too many requests. Please wait a moment and try again.",
  UNAUTHORIZED: "Not authorized.",
  RELAYER_UNAVAILABLE: "The relayer is temporarily unavailable. Please try again later.",
  INTERNAL_ERROR: "Unexpected error."
};

export const HTTP_STATUS: Record<RejectCode, number> = {
  ELECTION_NOT_OPEN: 409,
  VOTING_ENDED: 409,
  ALREADY_VOTED: 409,
  WRONG_ELECTION: 422,
  INVALID_CANDIDATE: 422,
  INVALID_PROOF: 422,
  NOT_ELIGIBLE: 422,
  REJECTED: 422
};

export function errorBody(code: ApiErrorCode, details?: unknown) {
  return { error: { code, message: MESSAGES[code], ...(details === undefined ? {} : { details }) } };
}
