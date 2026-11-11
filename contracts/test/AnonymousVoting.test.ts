import { expect } from "chai";
import { network } from "hardhat";
import { Identity } from "@semaphore-protocol/identity";
import { Group } from "@semaphore-protocol/group";
import { generateProof } from "@semaphore-protocol/proof";

const { ethers } = await network.create();

// Statuses mirror the enum in AnonymousVoting.sol
const Setup = 0n, Open = 1n, Closed = 2n;
const DAY = 24n * 60n * 60n;

/** Moves the local chain clock forward and mines a block. */
async function advanceTime(seconds: bigint) {
  await ethers.provider.send("evm_increaseTime", [Number(seconds)]);
  await ethers.provider.send("evm_mine", []);
}

async function deploySemaphore() {
  const poseidon = await ethers.deployContract("PoseidonT3");
  const verifier = await ethers.deployContract("SemaphoreVerifier");
  const factory = await ethers.getContractFactory("Semaphore", {
    libraries: { PoseidonT3: await poseidon.getAddress() }
  });
  const semaphore = await factory.deploy(await verifier.getAddress());
  await semaphore.waitForDeployment();
  return semaphore;
}

/** Builds a fresh election with 3 voters and two candidates, still in Setup. */
async function setup() {
  const [admin, relayer, stranger] = await ethers.getSigners();
  const semaphore = await deploySemaphore();
  const voting = await ethers.deployContract(
    "AnonymousVoting",
    [await semaphore.getAddress(), admin.address, "Student Council 2026"]
  );

  await voting.addCandidate("Alice");
  await voting.addCandidate("Bob");

  const identities = [new Identity(), new Identity(), new Identity()];
  const group = new Group(identities.map((i) => i.commitment));
  await voting.addVoters(identities.map((i) => i.commitment));

  return { voting, semaphore, admin, relayer, stranger, identities, group };
}

/** Makes a vote proof the way the student's browser will. */
async function makeProof(voting: any, identity: Identity, group: Group, candidateId: bigint) {
  return generateProof(identity, group, candidateId, await voting.scope());
}

describe("AnonymousVoting", function () {
  this.timeout(300_000); // first proof downloads circuit artifacts

  // snarkjs keeps a pool of worker threads alive in a global curve object;
  // without terminating it the test process never exits.
  after(async () => {
    await (globalThis as any).curve_bn128?.terminate?.();
  });

  describe("setup phase", () => {
    it("starts in Setup and the contract owns the Semaphore group", async () => {
      const { voting, semaphore } = await setup();
      expect(await voting.status()).to.equal(Setup);
      expect(await voting.voterCount()).to.equal(3n);
      expect(await voting.candidateCount()).to.equal(2n);
      // Nobody but the contract may add members directly to the group.
      await expect(semaphore.addMember(await voting.groupId(), 123n))
        .to.be.revertedWithCustomError(semaphore, "Semaphore__CallerIsNotTheGroupAdmin");
    });

    it("only the admin can manage the election", async () => {
      const { voting, stranger } = await setup();
      const asStranger = voting.connect(stranger);
      await expect(asStranger.addCandidate("Eve")).to.be.revertedWithCustomError(voting, "OwnableUnauthorizedAccount");
      await expect(asStranger.addVoters([1n])).to.be.revertedWithCustomError(voting, "OwnableUnauthorizedAccount");
      await expect(asStranger.openVoting(DAY)).to.be.revertedWithCustomError(voting, "OwnableUnauthorizedAccount");
      await expect(asStranger.closeVoting()).to.be.revertedWithCustomError(voting, "OwnableUnauthorizedAccount");
    });

    it("refuses to open without two candidates or without voters", async () => {
      const [admin] = await ethers.getSigners();
      const semaphore = await deploySemaphore();
      const voting = await ethers.deployContract("AnonymousVoting", [await semaphore.getAddress(), admin.address, "x"]);
      await voting.addCandidate("Only one");
      await expect(voting.openVoting(DAY)).to.be.revertedWithCustomError(voting, "NeedAtLeastTwoCandidates");
      await voting.addCandidate("Second");
      await expect(voting.openVoting(DAY)).to.be.revertedWithCustomError(voting, "NoVoters");
    });

    it("rejects empty candidate names and empty voter lists", async () => {
      const { voting } = await setup();
      await expect(voting.addCandidate("")).to.be.revertedWithCustomError(voting, "EmptyName");
      await expect(voting.addVoters([])).to.be.revertedWithCustomError(voting, "NoVoters");
    });

    it("freezes candidates and voters once voting is open", async () => {
      const { voting } = await setup();
      await voting.openVoting(DAY);
      await expect(voting.addCandidate("Late")).to.be.revertedWithCustomError(voting, "InvalidStatus");
      await expect(voting.addVoters([999n])).to.be.revertedWithCustomError(voting, "InvalidStatus");
      await expect(voting.openVoting(DAY)).to.be.revertedWithCustomError(voting, "InvalidStatus");
    });
  });

  describe("voting", () => {
    it("rejects votes before the election opens", async () => {
      const { voting, identities, group } = await setup();
      const proof = await makeProof(voting, identities[0], group, 0n);
      await expect(voting.castVote(proof)).to.be.revertedWithCustomError(voting, "InvalidStatus");
    });

    it("accepts valid votes from a relayer, tallies them, and emits an anonymous event", async () => {
      const { voting, relayer, identities, group } = await setup();
      await voting.openVoting(DAY);

      const p0 = await makeProof(voting, identities[0], group, 0n);
      const p1 = await makeProof(voting, identities[1], group, 1n);
      const p2 = await makeProof(voting, identities[2], group, 0n);

      // The relayer, a plain address that is NOT a voter, submits all of them.
      await expect(voting.connect(relayer).castVote(p0))
        .to.emit(voting, "VoteCast").withArgs(0n, p0.nullifier);
      await voting.connect(relayer).castVote(p1);
      await voting.connect(relayer).castVote(p2);

      expect(await voting.totalVotes()).to.equal(3n);
      const [names, votes] = await voting.getResults();
      expect([...names]).to.deep.equal(["Alice", "Bob"]);
      expect([...votes]).to.deep.equal([2n, 1n]);
    });

    it("rejects a second vote from the same identity (duplicate nullifier)", async () => {
      const { voting, semaphore, identities, group } = await setup();
      await voting.openVoting(DAY);

      const first = await makeProof(voting, identities[0], group, 0n);
      await voting.castVote(first);

      // Replaying the same proof
      await expect(voting.castVote(first))
        .to.be.revertedWithCustomError(semaphore, "Semaphore__YouAreUsingTheSameNullifierTwice");
      // Trying to switch candidate with a fresh proof: same identity + same scope = same nullifier
      const second = await makeProof(voting, identities[0], group, 1n);
      expect(second.nullifier).to.equal(first.nullifier);
      await expect(voting.castVote(second))
        .to.be.revertedWithCustomError(semaphore, "Semaphore__YouAreUsingTheSameNullifierTwice");
      expect(await voting.totalVotes()).to.equal(1n);
    });

    it("rejects a vote from someone who is not in the eligible group", async () => {
      const { voting, semaphore, identities } = await setup();
      await voting.openVoting(DAY);

      const outsider = new Identity();
      const fakeGroup = new Group([...identities.map((i) => i.commitment), outsider.commitment]);
      const proof = await makeProof(voting, outsider, fakeGroup, 0n);
      await expect(voting.castVote(proof))
        .to.be.revertedWithCustomError(semaphore, "Semaphore__MerkleTreeRootIsNotPartOfTheGroup");
      expect(await voting.totalVotes()).to.equal(0n);
    });

    it("rejects a proof made for a different scope (another election)", async () => {
      const { voting, identities, group } = await setup();
      await voting.openVoting(DAY);
      const proof = await generateProof(identities[0], group, 0n, 42n);
      await expect(voting.castVote(proof)).to.be.revertedWithCustomError(voting, "WrongScope");
    });

    it("rejects a candidate that does not exist", async () => {
      const { voting, identities, group } = await setup();
      await voting.openVoting(DAY);
      const proof = await makeProof(voting, identities[0], group, 5n);
      await expect(voting.castVote(proof)).to.be.revertedWithCustomError(voting, "InvalidCandidate");
    });

    it("rejects a tampered ballot: the relayer cannot change the candidate", async () => {
      const { voting, semaphore, identities, group } = await setup();
      await voting.openVoting(DAY);
      const proof = await makeProof(voting, identities[0], group, 0n);
      const tampered = { ...proof, message: 1n };
      await expect(voting.castVote(tampered))
        .to.be.revertedWithCustomError(semaphore, "Semaphore__InvalidProof");
      expect(await voting.totalVotes()).to.equal(0n);
    });

    it("rejects votes after the election is closed, and keeps results readable", async () => {
      const { voting, identities, group } = await setup();
      await voting.openVoting(DAY);
      await voting.castVote(await makeProof(voting, identities[0], group, 1n));
      await expect(voting.closeVoting()).to.emit(voting, "VotingClosed").withArgs(1n);
      expect(await voting.status()).to.equal(Closed);

      const late = await makeProof(voting, identities[1], group, 0n);
      await expect(voting.castVote(late)).to.be.revertedWithCustomError(voting, "InvalidStatus");

      const [, votes] = await voting.getResults();
      expect([...votes]).to.deep.equal([0n, 1n]);
    });
  });

  describe("voting timer", () => {
    it("only accepts durations from 60 seconds to 30 days", async () => {
      const { voting } = await setup();
      await expect(voting.openVoting(59n)).to.be.revertedWithCustomError(voting, "InvalidDuration").withArgs(60n, 30n * DAY);
      await expect(voting.openVoting(30n * DAY + 1n)).to.be.revertedWithCustomError(voting, "InvalidDuration");
      await expect(voting.openVoting(60n)).to.emit(voting, "VotingOpened");
    });

    it("records when voting ends", async () => {
      const { voting } = await setup();
      const tx = await voting.openVoting(3600n);
      const block = await ethers.provider.getBlock((await tx.wait())!.blockNumber);
      expect(await voting.votingEndsAt()).to.equal(BigInt(block!.timestamp) + 3600n);
    });

    it("closes by itself when the time runs out: late votes are refused and results are final", async () => {
      const { voting, identities, group } = await setup();
      await voting.openVoting(600n);
      await voting.castVote(await makeProof(voting, identities[0], group, 0n));
      const late = await makeProof(voting, identities[1], group, 1n);
      const endsAt = await voting.votingEndsAt();

      // Jump to one second before the end: still open.
      const now = BigInt((await ethers.provider.getBlock("latest"))!.timestamp);
      await advanceTime(endsAt - now - 1n);
      expect(await voting.status()).to.equal(Open);

      await advanceTime(1n);
      expect(await voting.status()).to.equal(Closed, "no transaction needed to close");
      await expect(voting.castVote(late)).to.be.revertedWithCustomError(voting, "VotingEnded");
      await expect(voting.closeVoting()).to.be.revertedWithCustomError(voting, "InvalidStatus");
      expect(await voting.totalVotes()).to.equal(1n);
    });

    it("lets the owner close early, which also moves the end time", async () => {
      const { voting, identities, group } = await setup();
      await voting.openVoting(DAY);
      const tx = await voting.closeVoting();
      const block = await ethers.provider.getBlock((await tx.wait())!.blockNumber);
      expect(await voting.votingEndsAt()).to.equal(BigInt(block!.timestamp));
      expect(await voting.status()).to.equal(Closed);
      await expect(voting.castVote(await makeProof(voting, identities[0], group, 0n))).to.be.revertedWithCustomError(voting, "InvalidStatus");
    });

    it("has no end time before voting opens", async () => {
      const { voting } = await setup();
      expect(await voting.votingEndsAt()).to.equal(0n);
      expect(await voting.status()).to.equal(Setup);
    });
  });
});
