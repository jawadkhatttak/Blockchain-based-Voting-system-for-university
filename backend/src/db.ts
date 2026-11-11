import { MongoClient, type Collection, type Db } from "mongodb";
import type { GroupScanStore } from "./chain.ts";

/**
 * submitted  student sent a commitment; may still replace it
 * rejected   admin rejected it (or student was blocked); student may submit a new one
 * approved   admin approved it; locked from now on
 * onchain    confirmed in the Semaphore group on-chain
 *
 * A registration is "batched" (batchId set) once it was handed to the admin for an on-chain
 * addVoters transaction. Batched registrations can't be rejected or replaced.
 */
export type RegistrationStatus = "submitted" | "rejected" | "approved" | "onchain";

export interface StudentDoc {
  _id: string; // university ID
  name: string;
  program: string;
  /** Eligibility as last reported by the university. */
  eligible: boolean;
  /** Admin override: blocked students can't register. */
  blocked: boolean;
}

export interface RegistrationDoc {
  _id: string; // university ID: one registration per student for the (single) election
  commitment: string;
  status: RegistrationStatus;
  batchId: string | null;
  rejectionReason: string | null;
  acceptedNoRecoveryPolicyAt: Date;
  submittedAt: Date;
  decidedAt: Date | null;
  onchainAt: Date | null;
}

export interface BatchDoc {
  _id: string;
  commitments: string[];
  status: "pending" | "confirmed" | "released";
  createdBy: string;
  createdAt: Date;
}

export interface AdminDoc {
  _id: string; // username
  passwordHash: string;
  createdAt: Date;
}

export interface ElectionInfoDoc {
  _id: "current";
  description: string;
  registrationDeadline: Date | null;
  votingStartsAt: Date | null;
  /** keyed by on-chain candidate id */
  candidateProfiles: Record<string, { bio: string }>;
  updatedAt: Date;
}

export interface GroupScanDoc {
  _id: string; // contract address
  members: string[];
  scannedTo: number;
  updatedAt: Date;
}

export interface Collections {
  students: Collection<StudentDoc>;
  registrations: Collection<RegistrationDoc>;
  batches: Collection<BatchDoc>;
  admins: Collection<AdminDoc>;
  electionInfo: Collection<ElectionInfoDoc>;
  groupScan: Collection<GroupScanDoc>;
  meta: Collection<MetaDoc>;
}

/** Records which contract this database's election data belongs to. */
export interface MetaDoc {
  _id: "deployment";
  contractAddress: string;
  updatedAt: Date;
}

/** Stores the on-chain voter group scan. It only ever holds public, on-chain data. */
export function groupScanStore(col: Collection<GroupScanDoc>, contractAddress: string): GroupScanStore {
  const _id = contractAddress.toLowerCase();
  return {
    async load() {
      const doc = await col.findOne({ _id });
      return doc ? { members: doc.members, scannedTo: doc.scannedTo } : null;
    },
    async save({ members, scannedTo }) {
      await col.updateOne({ _id }, { $set: { members, scannedTo, updatedAt: new Date() } }, { upsert: true });
    },
    async clear() {
      await col.deleteOne({ _id });
    }
  };
}

export function collections(db: Db): Collections {
  return {
    students: db.collection<StudentDoc>("students"),
    registrations: db.collection<RegistrationDoc>("registrations"),
    batches: db.collection<BatchDoc>("batches"),
    admins: db.collection<AdminDoc>("admins"),
    electionInfo: db.collection<ElectionInfoDoc>("election_info"),
    groupScan: db.collection<GroupScanDoc>("group_scan"),
    meta: db.collection<MetaDoc>("meta")
  };
}

export async function ensureIndexes(c: Collections): Promise<void> {
  // The same commitment must never be registered twice: it would revert the whole on-chain batch.
  await c.registrations.createIndex({ commitment: 1 }, { unique: true });
  await c.registrations.createIndex({ status: 1, batchId: 1 });
}

export class DeploymentMismatchError extends Error {}

/**
 * Refuses to run on election data that belongs to a different contract (e.g. after a redeploy):
 * registrations marked "on-chain" would point at a voter group that no longer exists.
 */
export async function ensureDeployment(c: Collections, contractAddress: string): Promise<void> {
  const address = contractAddress.toLowerCase();
  const meta = await c.meta.findOne({ _id: "deployment" });
  if (meta?.contractAddress === address) return;
  if (meta || (await c.registrations.countDocuments()) > 0) {
    throw new DeploymentMismatchError(
      `This database holds election data for contract ${meta?.contractAddress ?? "(unknown)"}, but the configured contract is ${address}. ` +
        "After a redeploy, clear the old election data with: npm run reset:election -w @uni-voting/backend -- --confirm"
    );
  }
  await c.meta.insertOne({ _id: "deployment", contractAddress: address, updatedAt: new Date() });
}

/**
 * Clears all data tied to one election (registrations, batches, election details, voter-group
 * scan) and binds the database to `contractAddress`. Student records and admin accounts are kept.
 */
export async function resetElectionData(c: Collections, contractAddress: string) {
  const [registrations, batches, electionInfo, groupScan] = await Promise.all([
    c.registrations.deleteMany({}),
    c.batches.deleteMany({}),
    c.electionInfo.deleteMany({}),
    c.groupScan.deleteMany({})
  ]);
  await c.meta.updateOne(
    { _id: "deployment" },
    { $set: { contractAddress: contractAddress.toLowerCase(), updatedAt: new Date() } },
    { upsert: true }
  );
  return {
    registrations: registrations.deletedCount,
    batches: batches.deletedCount,
    electionInfo: electionInfo.deletedCount,
    groupScan: groupScan.deletedCount
  };
}

export async function connect(uri: string): Promise<MongoClient> {
  const client = new MongoClient(uri, { appName: "uni-voting-backend" });
  await client.connect();
  return client;
}
