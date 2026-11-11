import { Contract, Interface, JsonRpcProvider, zeroPadValue, toBeHex, type Log } from "ethers";
import { Group } from "@semaphore-protocol/group";

const STATUS = ["Setup", "Open", "Closed"] as const;
export type ElectionStatus = (typeof STATUS)[number];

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
  /** Unix seconds when voting ends (or ended); null before voting opens. Enforced by the contract. */
  votingEndsAt: number | null;
  blockNumber: number;
}

export interface GroupSnapshot {
  groupId: string;
  /** Leaves in tree order — exactly what `new Group(members)` needs to build a proof. */
  members: string[];
  root: string;
  blockNumber: number;
}

/** Read-only view of the election on-chain. An interface so routes can be tested without a node. */
export interface ElectionReader {
  snapshot(): Promise<ElectionSnapshot>;
  /** For each commitment: is it a member of the election's group on-chain? */
  hasMembers(commitments: string[]): Promise<boolean[]>;
  group(): Promise<GroupSnapshot>;
}

const VOTING_ABI = [
  "function electionName() view returns (string)",
  "function status() view returns (uint8)",
  "function getResults() view returns (string[] names, uint256[] votes)",
  "function totalVotes() view returns (uint256)",
  "function voterCount() view returns (uint256)",
  "function votingEndsAt() view returns (uint256)",
  "function groupId() view returns (uint256)",
  "function scope() view returns (uint256)",
  "function semaphore() view returns (address)"
];

const SEMAPHORE_ABI = [
  "function hasMember(uint256 groupId, uint256 identityCommitment) view returns (bool)",
  "function getMerkleTreeRoot(uint256 groupId) view returns (uint256)",
  "function getMerkleTreeSize(uint256 groupId) view returns (uint256)",
  "event MemberAdded(uint256 indexed groupId, uint256 index, uint256 identityCommitment, uint256 merkleTreeRoot)",
  "event MembersAdded(uint256 indexed groupId, uint256 startIndex, uint256[] identityCommitments, uint256 merkleTreeRoot)",
  "event MemberUpdated(uint256 indexed groupId, uint256 index, uint256 identityCommitment, uint256 newIdentityCommitment, uint256 merkleTreeRoot)",
  "event MemberRemoved(uint256 indexed groupId, uint256 index, uint256 identityCommitment, uint256 merkleTreeRoot)"
];

/** Saved progress of the voter-group scan, so a restart doesn't replay every block again. */
export interface GroupScanState {
  members: string[];
  scannedTo: number;
}

export interface GroupScanStore {
  load(): Promise<GroupScanState | null>;
  save(state: GroupScanState): Promise<void>;
  clear(): Promise<void>;
}

export interface EthersReaderOptions {
  rpcUrl: string;
  contractAddress: string;
  /** Block to start scanning Semaphore events from (the AnonymousVoting deploy block). */
  startBlock: number;
  /** Max block range per eth_getLogs call (free RPC tiers limit this, Alchemy free: 10). */
  logChunkSize: number;
  cacheMs: number;
  store?: GroupScanStore;
  onError?: (err: unknown) => void;
}

/** Merkle root for a member list ("0" for an empty group, as the contract reports). */
function rootOf(members: string[]): string {
  return members.length ? new Group(Array.from(members, (m) => BigInt(m ?? "0"))).root.toString() : "0";
}

const SAVE_EVERY_MS = 60_000;
const CHECKPOINT_EVERY_CHUNKS = 100;

export class EthersElectionReader implements ElectionReader {
  readonly #provider: JsonRpcProvider;
  readonly #voting: Contract;
  readonly #opts: EthersReaderOptions;
  readonly #semIface = new Interface(SEMAPHORE_ABI);
  #static: Promise<{ chainId: string; groupId: bigint; scope: bigint; semaphore: Contract }> | null = null;
  #snapshot: { at: number; value: Promise<ElectionSnapshot> } | null = null;

  // Incremental event scan state
  #members: string[] = [];
  #root = "0";
  #scannedTo: number;
  #restored = false;
  #lastSave = 0;
  #groupInFlight: Promise<GroupSnapshot> | null = null;
  #groupCache: { at: number; value: GroupSnapshot } | null = null;

  constructor(opts: EthersReaderOptions) {
    this.#opts = opts;
    this.#provider = new JsonRpcProvider(opts.rpcUrl, undefined, { batchMaxCount: 1 });
    this.#voting = new Contract(opts.contractAddress, VOTING_ABI, this.#provider);
    this.#scannedTo = opts.startBlock - 1;
  }

  /** Values that never change for a deployment. */
  #constants() {
    this.#static ??= (async () => {
      const [network, groupId, scope, semaphoreAddress] = await Promise.all([
        this.#provider.getNetwork(),
        this.#voting.groupId() as Promise<bigint>,
        this.#voting.scope() as Promise<bigint>,
        this.#voting.semaphore() as Promise<string>
      ]);
      return { chainId: network.chainId.toString(), groupId, scope, semaphore: new Contract(semaphoreAddress, SEMAPHORE_ABI, this.#provider) };
    })().catch((err) => {
      this.#static = null;
      throw err;
    });
    return this.#static;
  }

  snapshot(): Promise<ElectionSnapshot> {
    const now = Date.now();
    if (this.#snapshot && now - this.#snapshot.at < this.#opts.cacheMs) return this.#snapshot.value;
    const value = this.#readSnapshot();
    this.#snapshot = { at: now, value };
    value.catch(() => (this.#snapshot = null));
    return value;
  }

  async #readSnapshot(): Promise<ElectionSnapshot> {
    const c = await this.#constants();
    const blockNumber = await this.#provider.getBlockNumber();
    const at = { blockTag: blockNumber };
    const [name, status, [names, votes], totalVotes, voterCount, votingEndsAt] = await Promise.all([
      this.#voting.electionName(at),
      this.#voting.status(at),
      this.#voting.getResults(at),
      this.#voting.totalVotes(at),
      this.#voting.voterCount(at),
      this.#voting.votingEndsAt(at) as Promise<bigint>
    ]);
    return {
      chainId: c.chainId,
      contractAddress: await this.#voting.getAddress(),
      semaphoreAddress: await c.semaphore.getAddress(),
      groupId: c.groupId.toString(),
      scope: c.scope.toString(),
      name,
      status: STATUS[Number(status)] ?? "Setup",
      candidates: (names as string[]).map((n, i) => ({ id: i, name: n, votes: (votes as bigint[])[i].toString() })),
      totalVotes: totalVotes.toString(),
      voterCount: voterCount.toString(),
      votingEndsAt: votingEndsAt > 0n ? Number(votingEndsAt) : null,
      blockNumber
    };
  }

  async hasMembers(commitments: string[]): Promise<boolean[]> {
    const { groupId, semaphore } = await this.#constants();
    const out: boolean[] = [];
    for (let i = 0; i < commitments.length; i += 20) {
      const chunk = commitments.slice(i, i + 20);
      out.push(...(await Promise.all(chunk.map((c) => semaphore.hasMember(groupId, c) as Promise<boolean>))));
    }
    return out;
  }

  group(): Promise<GroupSnapshot> {
    if (this.#groupCache && Date.now() - this.#groupCache.at < this.#opts.cacheMs) return Promise.resolve(this.#groupCache.value);
    this.#groupInFlight ??= this.#scanGroup().finally(() => (this.#groupInFlight = null));
    return this.#groupInFlight;
  }

  /**
   * Keeps the voter group current in the background, so students never wait for a scan
   * and the block range to replay after a new batch stays tiny. Returns a stop function.
   */
  startGroupSync(intervalMs: number): () => void {
    const tick = () => void this.group().catch((err) => this.#opts.onError?.(err));
    tick();
    const timer = setInterval(tick, intervalMs);
    return () => clearInterval(timer);
  }

  async #restoreOnce(): Promise<void> {
    if (this.#restored) return;
    this.#restored = true;
    if (!this.#opts.store) return;
    try {
      const state = await this.#opts.store.load();
      if (state && state.scannedTo >= this.#opts.startBlock - 1) {
        this.#members = state.members;
        this.#scannedTo = state.scannedTo;
        this.#root = rootOf(state.members);
      }
    } catch (err) {
      this.#opts.onError?.(err);
    }
  }

  async #persist(changed: boolean): Promise<void> {
    const store = this.#opts.store;
    if (!store || (!changed && Date.now() - this.#lastSave < SAVE_EVERY_MS)) return;
    try {
      await store.save({ members: this.#members, scannedTo: this.#scannedTo });
      this.#lastSave = Date.now();
    } catch (err) {
      this.#opts.onError?.(err);
    }
  }

  /**
   * Brings the member list up to date and checks it against the on-chain root.
   *
   * The root commits to the whole list, so if it and the size are unchanged there is nothing to
   * fetch: eth_getLogs is only used for the blocks since the last check, and only when the group
   * really changed. That matters because free RPC plans allow very small log ranges.
   */
  async #scanGroup(): Promise<GroupSnapshot> {
    await this.#restoreOnce();
    const { groupId, semaphore } = await this.#constants();
    const head = await this.#provider.getBlockNumber();
    const at = { blockTag: head };
    const [onchainRoot, onchainSize] = await Promise.all([
      semaphore.getMerkleTreeRoot(groupId, at) as Promise<bigint>,
      semaphore.getMerkleTreeSize(groupId, at) as Promise<bigint>
    ]);
    const root = onchainRoot.toString();
    const size = Number(onchainSize);
    const matches = (members: string[], candidate: string) => members.length === size && candidate === root;

    let changed = false;
    if (!matches(this.#members, this.#root)) {
      const fromStart = this.#scannedTo === this.#opts.startBlock - 1;
      let members = await this.#replay(this.#scannedTo + 1, head, this.#members);
      let rebuilt = rootOf(members);
      if (!matches(members, rebuilt) && !fromStart) {
        // Saved progress is inconsistent (e.g. a reorg): rebuild from the deployment block.
        await this.#opts.store?.clear().catch((err) => this.#opts.onError?.(err));
        members = await this.#replay(this.#opts.startBlock, head, []);
        rebuilt = rootOf(members);
      }
      if (!matches(members, rebuilt)) {
        // Don't serve a tree that would produce invalid proofs. Rescan from scratch next time.
        this.#members = [];
        this.#root = "0";
        this.#scannedTo = this.#opts.startBlock - 1;
        throw new Error(`group reconstruction mismatch (size ${members.length} vs ${size})`);
      }
      this.#members = members;
      this.#root = rebuilt;
      changed = true;
    }

    this.#scannedTo = head;
    await this.#persist(changed);
    const value: GroupSnapshot = { groupId: groupId.toString(), members: this.#members, root: this.#root, blockNumber: head };
    this.#groupCache = { at: Date.now(), value };
    return value;
  }

  /** Applies the group's Semaphore events in [fromBlock, head] on top of `base`. */
  async #replay(fromBlock: number, head: number, base: string[]): Promise<string[]> {
    const { groupId, semaphore } = await this.#constants();
    const semaphoreAddress = await semaphore.getAddress();
    const topics = [
      ["MemberAdded", "MembersAdded", "MemberUpdated", "MemberRemoved"].map((e) => this.#semIface.getEvent(e)!.topicHash),
      zeroPadValue(toBeHex(groupId), 32)
    ];

    const members = [...base];
    let chunks = 0;
    for (let from = fromBlock; from <= head; from += this.#opts.logChunkSize) {
      const to = Math.min(head, from + this.#opts.logChunkSize - 1);
      const logs: Log[] = await this.#provider.getLogs({ address: semaphoreAddress, topics, fromBlock: from, toBlock: to });
      for (const log of logs) {
        const ev = this.#semIface.parseLog(log);
        if (!ev) continue;
        if (ev.name === "MembersAdded") {
          const start = Number(ev.args.startIndex);
          (ev.args.identityCommitments as bigint[]).forEach((c, i) => (members[start + i] = c.toString()));
        } else if (ev.name === "MemberAdded") {
          members[Number(ev.args.index)] = ev.args.identityCommitment.toString();
        } else if (ev.name === "MemberUpdated") {
          members[Number(ev.args.index)] = ev.args.newIdentityCommitment.toString();
        } else if (ev.name === "MemberRemoved") {
          members[Number(ev.args.index)] = "0";
        }
      }
      if (this.#opts.store && ++chunks % CHECKPOINT_EVERY_CHUNKS === 0) {
        await this.#opts.store.save({ members, scannedTo: to }).catch((err) => this.#opts.onError?.(err));
      }
    }
    return members;
  }

  destroy(): void {
    this.#provider.destroy();
  }
}
