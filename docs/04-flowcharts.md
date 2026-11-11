# 4. Process flowcharts

Each flowchart shows the checks made at one step and the result of each failed check. The codes in
the red boxes are the error codes the API returns, which the frontend turns into messages.

- [4.1 Login and eligibility](#41-login-and-eligibility)
- [4.2 Submitting a registration](#42-submitting-a-registration)
- [4.3 Adding students to the voter list](#43-adding-students-to-the-voter-list)
- [4.4 Casting a vote: browser checks](#44-casting-a-vote-browser-checks)
- [4.5 Casting a vote: relayer checks](#45-casting-a-vote-relayer-checks)
- [4.6 Submitting the transaction](#46-submitting-the-transaction)
- [4.7 Casting a vote: contract checks (final authority)](#47-casting-a-vote-contract-checks-final-authority)
- [4.8 Election status](#48-election-status)

## 4.1 Login and eligibility

```mermaid
flowchart TD
    A([Student submits ID and password]) --> B{Too many attempts<br/>from this IP or account?}
    B -- yes --> X1[/429 RATE_LIMITED/]
    B -- no --> C{Request well formed?}
    C -- no --> X2[/400 INVALID_REQUEST/]
    C -- yes --> D{University account exists<br/>and password correct?}
    D -- no --> X3[/401 INVALID_CREDENTIALS<br/>same response and timing for both cases/]
    D -- yes --> E[Save name, program, eligibility<br/>no password, no login time]
    E --> F[Issue 30-minute student token]
    F --> G{Eligible?<br/>enrolled and active}
    G -- yes --> H([Dashboard: you are eligible])
    G -- no --> I([Dashboard: not eligible,<br/>registration unavailable])

    classDef bad fill:#fdecea,stroke:#b42318,color:#7a1a12
    class X1,X2,X3 bad
```

## 4.2 Submitting a registration

```mermaid
flowchart TD
    A([POST /api/student/registration]) --> B{Valid token?}
    B -- no --> X0[/401 UNAUTHENTICATED/]
    B -- yes --> C{Commitment is a positive integer<br/>below the SNARK field, and<br/>no-recovery policy accepted?}
    C -- no --> X1[/400 INVALID_REQUEST/]
    C -- yes --> D[Re-check eligibility<br/>with the university]
    D --> E{Eligible?}
    E -- no --> X2[/403 NOT_ELIGIBLE/]
    E -- yes --> F{Blocked by an admin?}
    F -- yes --> X3[/403 BLOCKED/]
    F -- no --> G{Election status on-chain<br/>is Setup?}
    G -- "can't read chain" --> X4[/503 CHAIN_UNAVAILABLE/]
    G -- no --> X5[/409 REGISTRATION_CLOSED/]
    G -- yes --> H{Existing registration?}
    H -- "yes, on-chain" --> X6[/409 ALREADY_REGISTERED/]
    H -- "yes, approved or batched" --> X7[/409 REGISTRATION_LOCKED/]
    H -- "yes, same commitment<br/>still submitted" --> OK0([200 unchanged<br/>safe retry])
    H -- "none, or submitted/rejected<br/>with a different commitment" --> I{Commitment already<br/>in the on-chain group?}
    I -- yes --> X8[/409 COMMITMENT_IN_USE/]
    I -- no --> J{Commitment used by<br/>another student?<br/>unique index}
    J -- yes --> X8
    J -- no --> OK([201 / 200 status submitted])

    classDef bad fill:#fdecea,stroke:#b42318,color:#7a1a12
    classDef good fill:#e7f5ec,stroke:#166534,color:#14532d
    class X0,X1,X2,X3,X4,X5,X6,X7,X8 bad
    class OK,OK0 good
```

**Why approved registrations are locked:** if a student could swap their commitment after it was
handed to the admin for the chain, both the old and the new commitment could end up on-chain,
giving one student two votes.

## 4.3 Adding students to the voter list

```mermaid
flowchart TD
    A([Admin: Prepare batch]) --> B{Election status is Setup?}
    B -- no --> X1[/409 REGISTRATION_CLOSED/]
    B -- yes --> C[Take approved registrations<br/>not yet in a batch]
    C --> D{Any already on-chain?<br/>hasMember}
    D -- yes --> D1[Mark those on-chain<br/>and leave them out]
    D -- no --> E
    D1 --> E{Anything left?}
    E -- no --> X2[/409 NOTHING_TO_BATCH/]
    E -- yes --> F[Lock them with a batch ID,<br/>shuffle the commitments]
    F --> G[Admin signs addVoters<br/>in MetaMask]
    G --> H{Transaction succeeded?}
    H -- "no: rejected or reverted" --> R[Admin releases the batch<br/>after a sync confirms<br/>nothing landed]
    R --> C
    H -- yes --> I[Sync: hasMember<br/>for each commitment]
    I --> J[Mark registrations on-chain,<br/>batch confirmed]
    J --> K{On-chain voter count equals<br/>registrations marked on-chain?}
    K -- yes --> OK([Voter list in sync])
    K -- no --> W([Warning: the group contains<br/>commitments this system<br/>didn't add])

    classDef bad fill:#fdecea,stroke:#b42318,color:#7a1a12
    classDef good fill:#e7f5ec,stroke:#166534,color:#14532d
    classDef warn fill:#fdf4e3,stroke:#8a5a00,color:#5c3d00
    class X1,X2 bad
    class OK good
    class W warn
```

## 4.4 Casting a vote: browser checks

These happen on the student's device before anything is sent.

```mermaid
flowchart TD
    A([Student opens /vote]) --> B{Election status<br/>using local end time}
    B -- Setup --> X1([Voting hasn't opened yet])
    B -- Closed --> X2([Voting has ended,<br/>link to results])
    B -- Open --> C[Load backup file or key]
    C --> D{Valid backup?<br/>key matches its commitment}
    D -- no --> X3([Backup error, try again])
    D -- yes --> E{Rebuilt voter group root<br/>equals on-chain root?}
    E -- no --> X4([Voter list doesn't match<br/>the blockchain, reload])
    E -- yes --> F{Identity is in<br/>the voter group?}
    F -- no --> X5([Not on the voter list<br/>no proof is generated])
    F -- yes --> G[Choose candidate and confirm]
    G --> H{More than 30 s<br/>before the end?}
    H -- no --> X6([Voting is closing:<br/>new votes not accepted])
    H -- yes --> I[Generate zero-knowledge proof<br/>on the device]
    I --> J([Send proof to the relayer<br/>without token or cookies])

    classDef bad fill:#fdecea,stroke:#b42318,color:#7a1a12
    classDef good fill:#e7f5ec,stroke:#166534,color:#14532d
    class X1,X2,X3,X4,X5,X6 bad
    class J good
```

## 4.5 Casting a vote: relayer checks

```mermaid
flowchart TD
    A([POST /api/votes]) --> B{Rate limit OK?}
    B -- no --> X0[/429 RATE_LIMITED/]
    B -- yes --> C{Body is a well-formed proof?<br/>8 points, decimal uint256s,<br/>no extra fields, under 8 KB}
    C -- no --> X1[/400 INVALID_REQUEST/]
    C -- yes --> D{Job with the same nullifier<br/>already exists, not failed?}
    D -- yes --> DUP{Earlier job confirmed?}
    DUP -- yes --> X2([200 existing = true:<br/>page shows ALREADY_VOTED,<br/>earlier vote stands])
    DUP -- no --> X2b([200 existing job:<br/>page keeps following it])
    D -- no --> E{Relayer healthy?<br/>RPC reachable, enough ETH}
    E -- no --> X3[/503 RELAYER_UNAVAILABLE/]
    E -- yes --> F{Dry run castVote<br/>estimateGas}
    F -- "RPC error" --> X3
    F -- "contract would revert" --> X4[/409 or 422 with code:<br/>ALREADY_VOTED, NOT_ELIGIBLE,<br/>INVALID_PROOF, VOTING_ENDED,<br/>ELECTION_NOT_OPEN, ...<br/>nothing stored/]
    F -- OK --> G{Insert job<br/>unique nullifier}
    G -- "lost a race" --> X2b
    G -- inserted --> H([202 queued:<br/>submit after a random delay])

    classDef bad fill:#fdecea,stroke:#b42318,color:#7a1a12
    classDef good fill:#e7f5ec,stroke:#166534,color:#14532d
    class X0,X1,X3,X4 bad
    class H good
```

**Duplicate voting is stopped at three levels:** the relayer refuses a second job for the same
nullifier, the dry run predicts Semaphore's rejection, and Semaphore itself refuses a nullifier it
has already stored. Only the last one is essential; the first two give the student a clear message
and save gas.

## 4.6 Submitting the transaction

```mermaid
flowchart TD
    A([Job queued]) --> B{Voting deadline<br/>within about 80 s?}
    B -- yes --> C[Send now]
    B -- no --> D[Wait a random 2-20 s]
    D --> C
    C --> E{Dry run again:<br/>would the contract accept it?}
    E -- no --> F1[/failed with the contract's<br/>reason, no gas spent/]
    E -- yes --> G{Gas estimate + 20%<br/>within MAX_GAS_LIMIT?}
    G -- no --> F2[/failed: GAS_LIMIT_EXCEEDED/]
    G -- yes --> H{Network fee below<br/>MAX_FEE_GWEI?}
    H -- no --> RETRY
    H -- yes --> I[Send castVote,<br/>one transaction at a time]
    I -- "RPC error" --> RETRY{Attempts left?}
    RETRY -- yes --> BACK[Wait, doubling<br/>each time] --> E
    RETRY -- no --> F3[/failed: RELAY_ERROR/]
    I -- sent --> J[submitted: poll for receipt]
    J --> K{Receipt}
    K -- "status 1" --> OK([confirmed, proof deleted])
    K -- "status 0" --> F4[/failed: TX_REVERTED/]
    K -- "none yet" --> L{Tracking attempts left?}
    L -- yes --> J
    L -- no --> F5[/failed: TX_TIMEOUT/]

    classDef bad fill:#fdecea,stroke:#b42318,color:#7a1a12
    classDef good fill:#e7f5ec,stroke:#166534,color:#14532d
    class F1,F2,F3,F4,F5 bad
    class OK good
```

A failed job can be retried: a new request with the same nullifier replaces it. If the relayer
restarts, queued and submitted jobs are picked up again from MongoDB.

## 4.7 Casting a vote: contract checks (final authority)

```mermaid
flowchart TD
    A(["castVote(proof)"]) --> B{"stored status is Open?"}
    B -- no --> X1[/revert InvalidStatus/]
    B -- yes --> C{"block time before<br/>votingEndsAt?"}
    C -- no --> X2[/revert VotingEnded/]
    C -- yes --> D{"proof.scope equals<br/>this election's scope?"}
    D -- no --> X3[/revert WrongScope<br/>proof made for another<br/>election or deployment/]
    D -- yes --> E{"proof.message is an<br/>existing candidate?"}
    E -- no --> X4[/revert InvalidCandidate/]
    E -- yes --> F["Semaphore.validateProof"]
    F --> G{"Nullifier already used?"}
    G -- yes --> X5[/revert YouAreUsingTheSameNullifierTwice<br/>student already voted/]
    G -- no --> H{"Merkle root belongs<br/>to the voter group?"}
    H -- no --> X6[/revert MerkleTreeRootIsNotPartOfTheGroup<br/>not an eligible voter/]
    H -- yes --> I{"Groth16 proof valid?<br/>candidate and scope bound in proof"}
    I -- no --> X7[/revert InvalidProof<br/>forged or tampered/]
    I -- yes --> J["Save nullifier"]
    J --> K["votes[candidate] += 1<br/>totalVotes += 1"]
    K --> OK(["emit VoteCast(candidate, nullifier)"])

    classDef bad fill:#fdecea,stroke:#b42318,color:#7a1a12
    classDef good fill:#e7f5ec,stroke:#166534,color:#14532d
    class X1,X2,X3,X4,X5,X6,X7 bad
    class OK good
```

The contract trusts nobody: not the relayer, not the backend, not the frontend. Even if all three
were compromised, they could not add a vote without a valid proof from an eligible identity,
change a vote's candidate, or make one identity vote twice.

## 4.8 Election status

How every part of the system decides what phase the election is in.

```mermaid
flowchart TD
    A([Read election]) --> B{"Stored status"}
    B -- Setup --> S([Setup:<br/>registration open,<br/>admin adds candidates and voters])
    B -- Closed --> C([Closed:<br/>admin closed early,<br/>results final])
    B -- Open --> D{"Current time before<br/>votingEndsAt?"}
    D -- no --> C2([Closed:<br/>time ran out,<br/>results final])
    D -- yes --> E{"More than 30 s left?"}
    E -- yes --> O([Open:<br/>new votes accepted])
    E -- no --> O2([Open, closing:<br/>vote page stops new votes,<br/>votes in progress still land])

    classDef setup fill:#e8eefb,stroke:#1e40af,color:#1e3a8a
    classDef open fill:#e7f5ec,stroke:#166534,color:#14532d
    classDef closed fill:#f1f3f6,stroke:#5b6470,color:#16191d
    class S setup
    class O,O2 open
    class C,C2 closed
```

| Where | How it decides |
| --- | --- |
| Contract | `status()` returns Closed once `block.timestamp >= votingEndsAt`. `castVote` checks the same. |
| Backend | Reads `status()` and `votingEndsAt()` from the chain, cached for about 5 seconds. |
| Frontend | Uses the backend's status, but also compares `votingEndsAt` with the local clock, so pages switch to "ended" exactly on time. Stops new votes 30 seconds before the end. |
| Relayer | Reads `votingEndsAt` on each health check and skips the random privacy delay near the deadline. |
