# Component reference

Detailed description of each part of the system. For the big picture, start with the
[architecture](01-architecture.md).

## Smart contracts

[`contracts/contracts/AnonymousVoting.sol`](../contracts/contracts/AnonymousVoting.sol) holds a single
election.

| Phase | Allowed actions |
| --- | --- |
| `Setup` | Admin: `addCandidate(name)`, `addVoters(commitments[])` |
| `Open` | Anyone (normally the relayer): `castVote(proof)`. Admin: `closeVoting()` to end early |
| `Closed` | Read-only; results are final. Reached automatically when the time runs out, or by `closeVoting()` |

The admin calls `openVoting(durationSeconds)` to move from `Setup` to `Open`. It needs at least
2 candidates and 1 voter, and a duration from 60 seconds to 30 days. After that, candidates and
voters are frozen, so the voter group's Merkle root never changes during voting.

**Voting timer.** `openVoting` stores `votingEndsAt = block.timestamp + durationSeconds`. No
transaction is needed to end the election: once `votingEndsAt` has passed, `castVote` reverts with
`VotingEnded` and `status()` reports `Closed`. The admin can still close early with
`closeVoting()`, which sets `votingEndsAt` to the closing time. Block timestamps can differ from
real time by a few seconds, so the vote page stops accepting new votes 30 seconds before the end,
and the relayer skips its random privacy delay when the deadline is near.

The contract creates its own Semaphore group and is that group's admin. Nobody can add members
except through `addVoters`.

`castVote` rejects a vote, and the transaction reverts, when:

- The election is not `Open` (`InvalidStatus`), or its time has run out (`VotingEnded`).
- The proof is for another election or deployment (`WrongScope`).
- The candidate does not exist (`InvalidCandidate`).
- The voter is not in the group (`Semaphore__MerkleTreeRootIsNotPartOfTheGroup`).
- The proof is invalid or tampered with (`Semaphore__InvalidProof`).
- The student already voted (`Semaphore__YouAreUsingTheSameNullifierTwice`).

Events: `CandidateAdded`, `VotersAdded`, `VotingOpened(endsAt)`, `VotingClosed` (early close only), and
`VoteCast(candidateId, nullifier)`, emitted once for every accepted vote.

### Stack and versions

Hardhat 3.21, Solidity 0.8.28, Semaphore 4.14.5 (contracts, identity, group, proof, utils),
ethers 6, OpenZeppelin 5 (`Ownable`). Tested on Node 26.

The scope used in proofs is `keccak256(chainId, contractAddress)`. It is public, and clients read it
with `scope()`.

## Relayer

[`relayer/`](../relayer/) is a small Express service. It accepts a vote proof, submits it to
`castVote` from its own wallet, and tracks the transaction. It never sees who the student is.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/votes` | Body: `{ "proof": <object returned by generateProof()> }`. Returns `202` with a job `{ id, status }` |
| `GET /api/votes/:id` | Job status: `queued`, `submitted`, `confirmed` (with `txHash` and `blockNumber`), or `failed` (with `error`) |
| `GET /health` | `503` if the RPC is unreachable or the relayer wallet is below `MIN_BALANCE_ETH` |

What happens to a vote:

1. **Validate.** The request is checked strictly: every field must be a decimal `uint256` string,
   `points` must have 8 entries, unknown fields are rejected, and the body is capped at 8 KB.
2. **Dry-run.** The vote is simulated against the contract with `estimateGas`, so a vote the
   contract would reject is refused immediately. The response carries a clear code:
   `ALREADY_VOTED`, `NOT_ELIGIBLE`, `INVALID_PROOF`, `ELECTION_NOT_OPEN` or `INVALID_CANDIDATE`.
   The contract still enforces every rule when the vote is mined. The relayer only saves gas.
3. **Idempotency.** Jobs are keyed by nullifier. Resubmitting the same vote returns the original
   job instead of sending twice. A *failed* job can be retried.
4. **Privacy delay.** Each vote waits a random 2–20 s before sending, by default. On-chain times then
   don't line up with when students clicked "vote".
5. **Send.** Transactions go out one at a time from a single send queue, so nonces stay in order.
   Each send uses a gas limit of the estimate plus 20%, capped by `MAX_GAS_LIMIT`. Sending pauses
   while network fees are above `MAX_FEE_GWEI`. Transient errors are retried with exponential
   backoff.
6. **Track.** The relayer polls for the receipt until it is confirmed, reverted or timed out. After
   a restart, unfinished jobs are picked up from MongoDB again.

What it stores (in its own MongoDB database, `vote_jobs`): job ID, nullifier, status, tx hash and
error code. The proof is deleted once the job finishes. It never stores or logs IP addresses,
request bodies or anything about the student. Rate limiting keeps IPs only in memory.

`GET /api/admin/jobs` gives the admin Transactions page the counts and status of vote jobs. Only the
backend calls it, using the shared `RELAYER_MONITOR_TOKEN`. It leaves out timestamps, nullifiers and
proofs; a job unfinished after 10 minutes is flagged as `stuck` instead.

Configuration is in [`relayer/.env.example`](../relayer/.env.example). Copy it to `relayer/.env`.

## Backend

[`backend/`](../backend/) is an Express service backed by MongoDB Atlas. It handles student login,
voter registration and election administration. **It holds no private key.** Every on-chain admin
action is signed by the admin's MetaMask wallet in the admin UI, and the backend then checks the
chain to confirm what actually happened.

### University login (simulated)

Students sign in with a university ID and password. These are checked by a `UniversityProvider`.
This project ships a `MockUniversityProvider`, which uses test accounts stored in a **separate**
database (`MOCK_UNIVERSITY_DB`). A real SSO or student-records API could replace it by implementing
the same two methods.

The application's own database stores **no student passwords and no login timestamps**. Login times
could otherwise be matched against when votes appear on-chain. Sessions are short-lived bearer
tokens (JWT, HS256), 30 minutes for students and 60 for admins. Logins are rate-limited per IP and
per account. An unknown ID and a wrong password return the same error and take the same time.

### Registration flow

| Step | Who | What |
| --- | --- | --- |
| 1 | Student | Signs in. Eligibility is "enrolled and active" according to the university, and is re-checked at registration. |
| 2 | Student (browser) | Creates a Semaphore identity locally, backs up the secret, and accepts the no-recovery policy. |
| 3 | Student | `POST /api/student/registration` with **only the public commitment**. It can be replaced until an admin approves it. |
| 4 | Admin | Approves (or rejects) registrations. Blocked or ineligible students are skipped. |
| 5 | Admin | `POST /api/admin/batches` returns a **shuffled** batch of approved commitments. The registrations are then locked. |
| 6 | Admin (MetaMask) | Calls `AnonymousVoting.addVoters(commitments)`. |
| 7 | Admin | `POST /api/admin/sync`. The backend checks `hasMember` on-chain and marks registrations `onchain`. It also reports whether the on-chain voter count matches its records. |

Safeguards:

- **Commitment validation.** Commitments are validated exactly as Semaphore's Merkle tree validates
  them: non-zero, below the SNARK field, and unique. A unique index enforces uniqueness. One bad
  commitment would revert the whole batch.
- **Locking.** A commitment that has been approved or batched can't be swapped. Otherwise an old
  commitment and its replacement could *both* end up on-chain, giving one student two votes.
- **Abandoned batches.** A batch the admin gave up on (for example, rejected in MetaMask) can be
  released and re-issued, but only after a sync confirms it never landed.
- **Registration closes** when voting opens. The contract freezes membership at that point too.

### Endpoints

| Area | Endpoints |
| --- | --- |
| Auth | `POST /api/auth/student/login`, `POST /api/auth/admin/login` |
| Student (token) | `GET /api/student/me`, `POST /api/student/registration` |
| Public (no token) | `GET /api/election` (on-chain state + metadata), `GET /api/election/group` (voter group in tree order, verified against the on-chain root; used to build proofs) |
| Admin (token) | `GET /api/admin/overview`, `GET /api/admin/registrations`, `POST /api/admin/registrations/approve`, `POST /api/admin/registrations/reject`, `POST /api/admin/batches`, `GET /api/admin/batches[/:id]`, `POST /api/admin/batches/:id/release`, `POST /api/admin/sync`, `GET /api/admin/transactions`, `GET /api/admin/students`, `PATCH /api/admin/students/:id`, `PUT /api/admin/election-info` |

The voting page should fetch the public endpoints **without** the student's token, so its requests
can't be linked to a login.

`GET /api/election/group` rebuilds the group from Semaphore's `MembersAdded` and related events. It
refuses to serve a member list whose root differs from the on-chain root. Free RPC plans allow very
small `eth_getLogs` ranges (Alchemy's free plan allows 10 blocks), so the backend:

- reads the on-chain root first and only fetches logs if the group actually changed
- fetches logs only for the blocks since its last check, in `LOG_CHUNK_SIZE` ranges
- re-checks in the background every `GROUP_SYNC_MS`, so students don't wait for a scan
- saves its progress in MongoDB (`group_scan`), so a restart doesn't replay old blocks

Configuration is in [`backend/.env.example`](../backend/.env.example).

## Frontend

[`frontend/`](../frontend/) is a React 19 + Vite app (React Router 8, ethers 6, Semaphore 4.14.5). The
styling is plain CSS with design tokens, and it has light and dark themes.

| Page | Who | What |
| --- | --- | --- |
| `/` | Everyone | Election summary, the three steps, and how privacy is protected |
| `/login`, `/student` | Student | University sign-in, eligibility and registration status |
| `/student/register` | Student | Identity wizard: accept the no-recovery policy → create the identity in the browser → download or copy the backup → **verify the backup by loading it again** → submit only the commitment |
| `/vote` | Anyone with a backup | **No sign-in.** Unlock the identity from the backup file or key → check it's in the voter group → choose a candidate → generate the ZK proof in the browser → send it to the relayer → follow it to confirmation |
| `/results` | Everyone | On-chain totals, turnout, and contract addresses (with explorer links) for independent checks |
| `/admin/*` | Admin | Overview and relayer health; MetaMask controls (add candidates, open voting for a chosen duration, close early); registration review; voter-list batches (prepare → `addVoters` in MetaMask → sync); vote transaction status; students (block or unblock); election details |

Privacy in the UI:

- **The voting page never uses the student session.** It loads the election and the voter group
  without a token. Requests to the relayer carry no `Authorization` header and no cookies; the
  browser test checks this while a student is signed in. If a student session is open, the page
  suggests signing out first.
- **The identity secret never leaves the browser.** It is dropped from memory once the commitment
  is submitted or the vote is confirmed.
- **The prover is loaded on demand.** snarkjs and about 3 MB of circuit files load only when a vote
  is cast. They are fetched from Semaphore's artifact CDN, so the voting device needs internet
  access.
- **Sessions are short-lived.** Sessions are kept in `sessionStorage`, which is cleared when the tab
  closes. The server expires them after 30 minutes for students and 60 for admins.

Configuration is in [`frontend/.env.example`](../frontend/.env.example), copied to
`frontend/.env.local`. The values are baked into the build. The defaults point at a local stack:
backend on `:4000`, relayer on `:4001`, chain 31337.
