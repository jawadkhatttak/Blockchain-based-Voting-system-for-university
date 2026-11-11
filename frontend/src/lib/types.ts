export type ElectionStatus = "Setup" | "Open" | "Closed";
export type RegistrationStatus = "submitted" | "rejected" | "approved" | "onchain";

export interface ElectionSnapshot {
  chainId: string;
  contractAddress: string;
  semaphoreAddress: string;
  groupId: string;
  scope: string;
  name: string;
  status: ElectionStatus;
  candidates: { id: number; name: string; votes: string }[];
  totalVotes: string;
  voterCount: string;
  /** Unix seconds when voting ends (or ended); null before voting opens. */
  votingEndsAt: number | null;
  blockNumber: number;
}

export interface ElectionInfo {
  description: string;
  registrationDeadline: string | null;
  votingStartsAt: string | null;
  candidateProfiles: Record<string, { bio: string }>;
}

export interface ElectionResponse {
  onchain: ElectionSnapshot;
  info: ElectionInfo;
}

export interface GroupResponse {
  groupId: string;
  members: string[];
  root: string;
  blockNumber: number;
}

export interface StudentProfile {
  universityId: string;
  name: string;
  program: string;
  eligible: boolean;
  blocked?: boolean;
}

export interface Registration {
  status: RegistrationStatus;
  commitment: string;
  submittedAt: string;
  rejectionReason: string | null;
  onchainAt: string | null;
}

export interface MeResponse {
  student: StudentProfile & { blocked: boolean };
  registration: Registration | null;
  electionStatus: ElectionStatus | null;
  canRegister: boolean;
}

export interface LoginResponse<T> {
  token: string;
  expiresIn: number;
  student?: T;
  admin?: T;
}

export interface AdminOverview {
  registrations: Record<RegistrationStatus, number>;
  awaitingBatch: number;
  pendingBatches: number;
  students: number;
  onchain: ElectionSnapshot | null;
}

export interface AdminRegistration {
  universityId: string;
  name?: string;
  program?: string;
  eligible?: boolean;
  blocked?: boolean;
  status: RegistrationStatus;
  commitment: string;
  batchId: string | null;
  rejectionReason: string | null;
  submittedAt: string;
  decidedAt: string | null;
  onchainAt: string | null;
}

export interface BatchSummary {
  batchId: string;
  status: "pending" | "confirmed" | "released";
  size: number;
  createdBy: string;
  createdAt: string;
}

export interface SyncResult {
  checked: number;
  newlyOnchain: number;
  onchainTotal: number;
  chainVoterCount: number;
  consistent: boolean;
}

export interface VoteJob {
  id: string;
  status: "queued" | "submitted" | "confirmed" | "failed";
  txHash: string | null;
  blockNumber: number | null;
  error: string | null;
  /** Set when the relayer returns an earlier submission with the same nullifier. */
  existing?: boolean;
}

export type JobStatus = VoteJob["status"];

export interface RelayerJobs {
  counts: Record<JobStatus, number>;
  jobs: (Omit<VoteJob, "existing"> & { attempts: number; stuck: boolean })[];
}

export interface RelayerHealth {
  acceptingVotes: boolean;
  rpcReachable: boolean;
  fundsLow: boolean;
  chainId: string | null;
  lastCheckedAt: string | null;
}
