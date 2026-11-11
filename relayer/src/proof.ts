import { z } from "zod";

const MAX_UINT256 = (1n << 256n) - 1n;

/**
 * A uint256 sent as a decimal string (what @semaphore-protocol/proof produces) or a safe integer.
 * Hex and negative values are rejected.
 */
const uint256 = z
  .union([z.string().regex(/^(0|[1-9][0-9]{0,77})$/, "must be a decimal integer string"), z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)])
  .transform((v) => BigInt(v))
  .refine((v) => v <= MAX_UINT256, "exceeds uint256");

/** Body of POST /api/votes: exactly the object generateProof() returns, under `proof`. */
export const voteRequestSchema = z
  .object({
    proof: z
      .object({
        merkleTreeDepth: uint256.refine((v) => v >= 1n && v <= 32n, "must be between 1 and 32"),
        merkleTreeRoot: uint256,
        nullifier: uint256,
        message: uint256,
        scope: uint256,
        points: z.array(uint256).length(8)
      })
      .strict()
  })
  .strict();

/** Proof in the shape the contract's castVote((...)) tuple expects. */
export interface ProofArgs {
  merkleTreeDepth: bigint;
  merkleTreeRoot: bigint;
  nullifier: bigint;
  message: bigint;
  scope: bigint;
  points: bigint[];
}

/** Same proof as decimal strings, for storage (BigInt isn't JSON/BSON friendly). */
export interface StoredProof {
  merkleTreeDepth: string;
  merkleTreeRoot: string;
  nullifier: string;
  message: string;
  scope: string;
  points: string[];
}

export function toStored(p: ProofArgs): StoredProof {
  return {
    merkleTreeDepth: p.merkleTreeDepth.toString(),
    merkleTreeRoot: p.merkleTreeRoot.toString(),
    nullifier: p.nullifier.toString(),
    message: p.message.toString(),
    scope: p.scope.toString(),
    points: p.points.map((x) => x.toString())
  };
}

export function fromStored(p: StoredProof): ProofArgs {
  return {
    merkleTreeDepth: BigInt(p.merkleTreeDepth),
    merkleTreeRoot: BigInt(p.merkleTreeRoot),
    nullifier: BigInt(p.nullifier),
    message: BigInt(p.message),
    scope: BigInt(p.scope),
    points: p.points.map((x) => BigInt(x))
  };
}
