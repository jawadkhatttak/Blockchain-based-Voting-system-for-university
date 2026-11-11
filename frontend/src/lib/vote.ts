import { Group } from "@semaphore-protocol/group";
import type { Identity } from "@semaphore-protocol/identity";
import type { GroupResponse } from "./types.ts";

export class VoteError extends Error {}

/** Rebuilds the voter group locally and checks it against the root the backend read from the chain. */
export function buildGroup(groupData: GroupResponse): Group {
  const group = new Group(groupData.members.map((m) => BigInt(m)));
  if (group.root.toString() !== groupData.root) {
    throw new VoteError("The voter list doesn't match the blockchain. Please reload and try again.");
  }
  return group;
}

export function isMember(group: Group, identity: Identity): boolean {
  return group.indexOf(identity.commitment) !== -1;
}

let lane: Promise<unknown> = Promise.resolve();

/**
 * Generates the Semaphore proof in the browser. The prover (snarkjs, plus ~3 MB of circuit files)
 * is loaded on demand. Calls are queued one at a time: snarkjs shares one worker pool per page.
 */
export function generateVoteProof(identity: Identity, group: Group, candidateId: number, scope: string) {
  const run = lane.then(async () => {
    const { generateProof } = await import("@semaphore-protocol/proof");
    return generateProof(identity, group, candidateId, scope);
  });
  lane = run.catch(() => undefined);
  return run;
}

export const RELAYER_ERROR_TEXT: Record<string, string> = {
  ALREADY_VOTED: "A vote from this identity has already been recorded. Each identity can vote once.",
  NOT_ELIGIBLE: "This identity is not in the eligible voter group.",
  INVALID_PROOF: "The vote proof was rejected. Please reload the page and try again.",
  ELECTION_NOT_OPEN: "Voting is not open.",
  VOTING_ENDED: "Voting has ended. Your vote arrived after the deadline and was not counted.",
  INVALID_CANDIDATE: "That candidate does not exist.",
  WRONG_ELECTION: "This proof was made for a different election.",
  TX_REVERTED: "The vote transaction was reverted on-chain.",
  TX_TIMEOUT: "The vote transaction wasn't confirmed in time. Submit again to check its status.",
  RELAY_ERROR: "The relayer couldn't submit your vote. Please try again.",
  GAS_LIMIT_EXCEEDED: "The relayer couldn't submit your vote (gas limit). Please contact the election office."
};
