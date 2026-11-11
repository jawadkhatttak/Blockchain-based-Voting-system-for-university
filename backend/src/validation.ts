import { z } from "zod";

/** BN254 scalar field. Semaphore's LeanIMT rejects leaves >= this, and 0. */
export const SNARK_SCALAR_FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

/** An identity commitment as a decimal string, 0 < c < SNARK_SCALAR_FIELD. */
const POSITIVE_DECIMAL = /^[1-9][0-9]{0,76}$/;
export const commitmentSchema = z
  .string()
  .regex(POSITIVE_DECIMAL, "must be a positive decimal integer")
  // zod still runs refinements after a failed regex, so re-check before calling BigInt().
  .refine((v) => !POSITIVE_DECIMAL.test(v) || BigInt(v) < SNARK_SCALAR_FIELD, "must be smaller than the SNARK scalar field");

export const universityIdSchema = z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9-]+$/, "invalid university ID");

export const universityIdListSchema = z.array(universityIdSchema).min(1).max(1000);
