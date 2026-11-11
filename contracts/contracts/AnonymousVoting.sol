// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ISemaphore} from "@semaphore-protocol/contracts/interfaces/ISemaphore.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title AnonymousVoting
/// @notice Single-election, anonymous voting for a university, built on Semaphore.
/// @dev Privacy model: Semaphore hides WHICH eligible member voted. The chosen candidate is the
/// proof's public `message`, so ballots and tallies are public by design (no encrypted ballots).
///
/// Trust model:
///  - This contract owns the Semaphore group, so only it can add members, and only through
///    `addVoters`, which only the owner (admin) may call and only before voting opens.
///  - `castVote` is permissionless. The relayer only pays gas; it cannot forge, alter or
///    redirect a vote, because the candidate is bound inside the zero-knowledge proof.
///  - The contract, not the relayer or the backend, is the source of truth for the tally.
///
/// Timing: voting opens for a fixed duration. No transaction is needed to end it: once
/// `votingEndsAt` has passed, votes are refused and `status()` reports Closed. The owner can
/// still close voting early.
contract AnonymousVoting is Ownable {
    enum Status {
        Setup, // candidates and voters can be added
        Open, // voting is live; membership and candidates are frozen
        Closed // voting finished (time ran out or closed early); results are final
    }

    uint256 public constant MIN_VOTING_DURATION = 60;
    uint256 public constant MAX_VOTING_DURATION = 30 days;

    ISemaphore public immutable semaphore;
    uint256 public immutable groupId;
    /// @notice Scope every proof must use. Bound to this chain and contract, so a proof made for
    /// another election or deployment cannot be replayed here.
    uint256 public immutable scope;

    string public electionName;
    /// @notice Unix time at which voting ends (0 until voting opens). Set to the closing time if
    /// the owner closes voting early.
    uint256 public votingEndsAt;
    uint256 public totalVotes;
    uint256 public voterCount;

    Status private _status;
    string[] private _candidateNames;
    uint256[] private _candidateVotes;

    event CandidateAdded(uint256 indexed candidateId, string name);
    event VotersAdded(uint256 count, uint256 totalVoters);
    event VotingOpened(uint256 endsAt);
    /// @dev Emitted only when the owner closes voting early.
    event VotingClosed(uint256 totalVotes);
    /// @dev Emitted for every accepted vote. Contains nothing that identifies the voter.
    event VoteCast(uint256 indexed candidateId, uint256 nullifier);

    error InvalidStatus(Status current);
    error EmptyName();
    error NoVoters();
    error NeedAtLeastTwoCandidates();
    error InvalidDuration(uint256 min, uint256 max);
    error VotingEnded();
    error WrongScope();
    error InvalidCandidate();

    modifier inStatus(Status expected) {
        Status current = status();
        if (current != expected) revert InvalidStatus(current);
        _;
    }

    constructor(
        ISemaphore semaphore_,
        address admin,
        string memory electionName_
    ) Ownable(admin) {
        semaphore = semaphore_;
        electionName = electionName_;
        scope = uint256(keccak256(abi.encode(block.chainid, address(this))));
        // This contract is the group admin, so nobody can add members behind its back.
        groupId = semaphore_.createGroup(address(this));
    }

    /// @notice The election's phase. Reports Closed as soon as the voting time has run out.
    function status() public view returns (Status) {
        if (_status == Status.Open && block.timestamp >= votingEndsAt) return Status.Closed;
        return _status;
    }

    // ------------------------------------------------------------------ admin

    function addCandidate(string calldata name) external onlyOwner inStatus(Status.Setup) {
        if (bytes(name).length == 0) revert EmptyName();
        _candidateNames.push(name);
        _candidateVotes.push(0);
        emit CandidateAdded(_candidateNames.length - 1, name);
    }

    /// @notice Adds identity commitments of verified students to the eligible group.
    /// @dev Batch several students per call so on-chain timing doesn't line up with any login.
    function addVoters(uint256[] calldata identityCommitments) external onlyOwner inStatus(Status.Setup) {
        if (identityCommitments.length == 0) revert NoVoters();
        semaphore.addMembers(groupId, identityCommitments);
        voterCount += identityCommitments.length;
        emit VotersAdded(identityCommitments.length, voterCount);
    }

    /// @notice Opens voting for `durationSeconds`. Candidates and voters are frozen from now on.
    function openVoting(uint256 durationSeconds) external onlyOwner inStatus(Status.Setup) {
        if (durationSeconds < MIN_VOTING_DURATION || durationSeconds > MAX_VOTING_DURATION) {
            revert InvalidDuration(MIN_VOTING_DURATION, MAX_VOTING_DURATION);
        }
        if (_candidateNames.length < 2) revert NeedAtLeastTwoCandidates();
        if (voterCount == 0) revert NoVoters();
        _status = Status.Open;
        votingEndsAt = block.timestamp + durationSeconds;
        emit VotingOpened(votingEndsAt);
    }

    /// @notice Ends voting before its time runs out.
    function closeVoting() external onlyOwner inStatus(Status.Open) {
        _status = Status.Closed;
        votingEndsAt = block.timestamp;
        emit VotingClosed(totalVotes);
    }

    // ----------------------------------------------------------------- voting

    /// @notice Casts an anonymous vote. Anyone may submit it (normally the relayer).
    /// @dev `proof.message` is the candidate id. Semaphore reverts on an invalid proof, a root that
    /// isn't part of the group, or a nullifier that was already used.
    function castVote(ISemaphore.SemaphoreProof calldata proof) external {
        if (_status != Status.Open) revert InvalidStatus(_status);
        if (block.timestamp >= votingEndsAt) revert VotingEnded();
        if (proof.scope != scope) revert WrongScope();
        if (proof.message >= _candidateNames.length) revert InvalidCandidate();

        semaphore.validateProof(groupId, proof);

        uint256 candidateId = proof.message;
        _candidateVotes[candidateId] += 1;
        totalVotes += 1;

        emit VoteCast(candidateId, proof.nullifier);
    }

    // ------------------------------------------------------------------ views

    function candidateCount() external view returns (uint256) {
        return _candidateNames.length;
    }

    function getCandidate(uint256 candidateId) external view returns (string memory name, uint256 votes) {
        if (candidateId >= _candidateNames.length) revert InvalidCandidate();
        return (_candidateNames[candidateId], _candidateVotes[candidateId]);
    }

    /// @notice Names and vote counts for all candidates, straight from chain state.
    function getResults() external view returns (string[] memory names, uint256[] memory votes) {
        return (_candidateNames, _candidateVotes);
    }
}
