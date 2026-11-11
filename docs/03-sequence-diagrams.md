# 3. Sequence diagrams

These show the order of messages between components for each main flow.

- [3.1 Student login](#31-student-login)
- [3.2 Registration: creating and submitting a voting identity](#32-registration-creating-and-submitting-a-voting-identity)
- [3.3 Admin adds registered students to the voter list](#33-admin-adds-registered-students-to-the-voter-list)
- [3.4 Opening voting with a timer](#34-opening-voting-with-a-timer)
- [3.5 Casting an anonymous vote](#35-casting-an-anonymous-vote)
- [3.6 Closing and results](#36-closing-and-results)

## 3.1 Student login

```mermaid
sequenceDiagram
    autonumber
    actor S as Student
    participant FE as Frontend (browser)
    participant BE as Backend
    participant UNI as University provider<br/>(mock_university DB)
    participant DB as App database

    S->>FE: Enter university ID and password
    FE->>BE: POST /api/auth/student/login
    Note over BE: Rate limit per IP and per account
    BE->>UNI: authenticate(id, password)
    alt Unknown ID or wrong password
        UNI-->>BE: null (same timing for both cases)
        BE-->>FE: 401 INVALID_CREDENTIALS
        FE-->>S: "University ID or password is incorrect"
    else Valid credentials
        UNI-->>BE: name, program, eligible (enrolled and active)
        BE->>DB: Upsert student (name, program, eligible)
        Note over DB: No password and no login time stored
        BE-->>FE: JWT (30 min) and profile
        FE->>FE: Keep token in sessionStorage
        FE->>BE: GET /api/student/me (Bearer token)
        BE-->>FE: Eligibility, registration status, election status
        FE-->>S: Show "My registration" dashboard
    end
```

## 3.2 Registration: creating and submitting a voting identity

```mermaid
sequenceDiagram
    autonumber
    actor S as Student
    participant FE as Frontend (browser)
    participant BE as Backend
    participant UNI as University provider
    participant CH as Blockchain (read-only)
    participant DB as App database

    S->>FE: Open "Create my voting identity"
    FE-->>S: No-recovery policy
    S->>FE: Accept policy
    FE->>FE: new Identity() (random secret, created locally)
    FE-->>S: Show commitment, offer backup
    S->>FE: Download backup file (or copy key)
    S->>FE: Load the backup again to verify it
    FE->>FE: Restored commitment == new commitment?
    S->>FE: Submit registration
    FE->>BE: POST /api/student/registration (commitment, acceptNoRecoveryPolicy = true)
    Note over FE,BE: Only the public commitment is sent. The secret stays in the browser.
    BE->>UNI: lookup(id) to re-check eligibility
    BE->>CH: Election status (must be Setup)
    BE->>CH: hasMember(commitment) (must be false)
    BE->>DB: Insert or replace registration (status submitted)
    Note over DB: Unique index on commitment
    BE-->>FE: 201 Registration (submitted)
    FE->>FE: Drop the secret from memory
    FE-->>S: "Registration submitted. Keep your backup safe."
```

## 3.3 Admin adds registered students to the voter list

```mermaid
sequenceDiagram
    autonumber
    actor A as Admin
    participant FE as Admin pages
    participant MM as MetaMask
    participant BE as Backend
    participant DB as App database
    participant AV as AnonymousVoting
    participant SEM as Semaphore

    A->>FE: Registrations, select students, Approve
    FE->>BE: POST /api/admin/registrations/approve
    BE->>DB: submitted to approved (eligible and not blocked only)
    A->>FE: Voter list, Prepare batch
    FE->>BE: POST /api/admin/batches
    BE->>AV: hasMember for each (skip any already on-chain)
    BE->>DB: Lock registrations with batchId
    BE-->>FE: Shuffled commitments
    A->>FE: Submit with MetaMask
    FE->>MM: addVoters(commitments)
    MM-->>A: Confirm transaction
    MM->>AV: addVoters(commitments) (signed by owner)
    AV->>SEM: addMembers(groupId, commitments)
    SEM-->>AV: New Merkle root
    AV-->>MM: Receipt (VotersAdded event)
    FE->>BE: POST /api/admin/sync
    BE->>AV: hasMember for each batched commitment
    BE->>DB: approved to onchain, batch confirmed
    BE-->>FE: Sync result (on-chain count matches?)
    Note over BE,SEM: The chain is the source of truth. The backend never trusts the admin's word that a batch landed.
```

## 3.4 Opening voting with a timer

```mermaid
sequenceDiagram
    autonumber
    actor A as Admin
    participant FE as Admin pages
    participant MM as MetaMask
    participant AV as AnonymousVoting
    participant BE as Backend
    participant RL as Relayer

    A->>FE: Overview, choose duration (10 min / 1 h / 24 h / custom)
    FE->>MM: openVoting(durationSeconds)
    MM->>AV: openVoting(durationSeconds)
    AV->>AV: Check Setup, duration 60 s to 30 days, at least 2 candidates and 1 voter
    AV->>AV: status = Open, votingEndsAt = now + duration
    AV-->>MM: VotingOpened(endsAt)
    BE->>AV: Read status and votingEndsAt (cached about 5 s)
    RL->>AV: Read votingEndsAt (every health check)
    FE-->>A: "Voting is open, closes automatically in ..."
```

## 3.5 Casting an anonymous vote

```mermaid
sequenceDiagram
    autonumber
    actor S as Student
    participant FE as Vote page (browser)
    participant BE as Backend (public, no token)
    participant CDN as Artifact CDN
    participant RL as Relayer
    participant DBR as Relayer database
    participant AV as AnonymousVoting
    participant SEM as Semaphore

    S->>FE: Open /vote (no sign-in needed)
    FE->>BE: GET /api/election and /api/election/group
    BE-->>FE: Status, end time, candidates, voter commitments, root
    S->>FE: Load backup file
    FE->>FE: Restore identity, rebuild group, root matches? identity in group?
    S->>FE: Choose candidate, confirm
    FE->>FE: More than 30 s before votingEndsAt?
    FE->>CDN: Download circuit files (first time only)
    FE->>FE: generateProof(identity, group, candidate, scope)
    Note over FE: The proof shows "I am one of the voters" and includes a nullifier tied to this election
    FE->>RL: POST /api/votes (proof only, no token, no cookies)
    RL->>RL: Validate schema, check nullifier not already in use
    RL->>AV: estimateGas(castVote) (dry run)
    alt Contract would reject
        RL-->>FE: 409/422 with code (ALREADY_VOTED, NOT_ELIGIBLE, VOTING_ENDED, ...)
        FE-->>S: Explain why
    else Dry run OK
        RL->>DBR: Store job (queued)
        RL-->>FE: 202 job id
        Note over RL: Random delay of 2-20 s (none near the deadline)
        RL->>AV: estimateGas again, then castVote(proof) (relayer pays gas)
        AV->>AV: Check Open, before end time, scope, candidate exists
        AV->>SEM: validateProof(groupId, proof)
        SEM->>SEM: Nullifier unused? Root in group? Proof valid?
        SEM-->>AV: OK (nullifier saved)
        AV->>AV: votes[candidate] += 1, emit VoteCast
        RL->>DBR: submitted (tx hash)
        loop Every 2 s until confirmed
            FE->>RL: GET /api/votes/{id}
            RL-->>FE: queued / submitted / confirmed
        end
        RL->>AV: Poll for receipt
        RL->>DBR: confirmed (block number), proof deleted
        FE->>FE: Forget the identity secret
        FE-->>S: "Your vote has been recorded" and transaction link
    end
```

## 3.6 Closing and results

```mermaid
sequenceDiagram
    autonumber
    actor V as Anyone
    participant FE as Results page
    participant BE as Backend
    participant AV as AnonymousVoting

    alt Time runs out
        Note over AV: block.timestamp >= votingEndsAt, so status() returns Closed and castVote reverts with VotingEnded. No transaction needed.
    else Admin closes early
        Note over AV: closeVoting() sets status Closed and votingEndsAt = now, emits VotingClosed
    end
    V->>FE: Open /results
    FE->>BE: GET /api/election
    BE->>AV: status(), getResults(), totalVotes(), voterCount(), votingEndsAt()
    AV-->>BE: Closed, names and vote counts
    BE-->>FE: On-chain snapshot
    FE-->>V: Final results, turnout, contract address to verify
    Note over V,AV: Anyone can call getResults() or replay the VoteCast events to check the count independently
```
