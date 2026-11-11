# 1. System architecture

## Components and how they communicate

```mermaid
flowchart LR
    subgraph Browsers["User devices (browser)"]
        direction TB
        SB["Student browser<br/>React app<br/>- Semaphore identity (secret stays here)<br/>- ZK proof generation (snarkjs)"]
        AB["Admin browser<br/>React admin pages"]
        MM["MetaMask<br/>(admin wallet = contract owner)"]
        AB --- MM
    end

    subgraph Services["Servers (Node.js)"]
        direction TB
        BE["Backend :4000<br/>Express<br/>login, registration,<br/>admin API, public election data"]
        RL["Relayer :4001<br/>Express + Submitter<br/>pays gas for votes"]
    end

    subgraph Atlas["MongoDB Atlas"]
        direction TB
        DBA[("App database<br/>students, registrations,<br/>batches, election_info,<br/>group_scan, admins, meta")]
        DBU[("mock_university<br/>demo student accounts<br/>and password hashes")]
        DBR[("relayer database<br/>vote_jobs")]
    end

    subgraph Chain["Ethereum Sepolia"]
        direction TB
        AV["AnonymousVoting<br/>(this project)"]
        SEM["Semaphore v4<br/>(official deployment)"]
        VER["SemaphoreVerifier"]
        AV -->|"addMembers / validateProof"| SEM
        SEM -->|"verify Groth16 proof"| VER
    end

    CDN["Semaphore artifact CDN<br/>circuit files (wasm, zkey)"]

    SB -->|"HTTPS + JWT: login, registration status,<br/>submit commitment"| BE
    SB -->|"HTTPS, no token: election data,<br/>voter group"| BE
    SB -->|"HTTPS, no token, no cookies:<br/>POST proof, poll status"| RL
    SB -->|"download once"| CDN
    AB -->|"HTTPS + admin JWT"| BE
    AB -->|"GET /health"| RL
    MM -->|"signed transactions: addCandidate,<br/>addVoters, openVoting, closeVoting"| AV

    BE --> DBA
    BE --> DBU
    BE -->|"read-only RPC: status, results,<br/>hasMember, group events"| AV
    BE -->|"monitor token:<br/>GET /api/admin/jobs"| RL

    RL --> DBR
    RL -->|"castVote(proof), signed by<br/>relayer wallet"| AV
```

### Components

| Component | Runs where | Responsibility | Holds a private key? |
| --- | --- | --- | --- |
| **Frontend** ([`frontend/`](../frontend/)) | Student and admin browsers | Student pages: sign-in, identity creation and backup, anonymous voting, results. Admin pages: approvals, voter list, election controls, transactions. Generates ZK proofs locally. | The student's Semaphore secret, only in the browser. The admin's wallet key stays inside MetaMask. |
| **Backend** ([`backend/`](../backend/)) | Server, port 4000 | Mock university login, eligibility, registration records, admin API, public election data. Reads the chain but never writes to it. | No |
| **Relayer** ([`relayer/`](../relayer/)) | Server, port 4001 | Accepts vote proofs, dry-runs them, submits `castVote` and pays the gas, tracks confirmation. | Yes: the relayer wallet, which holds a little Sepolia ETH |
| **AnonymousVoting** ([`contracts/`](../contracts/)) | Ethereum Sepolia | Source of truth: candidates, the voter group, voting phase and timer, vote counts. | n/a |
| **Semaphore** | Ethereum Sepolia (official deployment) | Stores the voter group (a Merkle tree), verifies proofs, remembers used nullifiers. | n/a |
| **MongoDB Atlas** | Cloud | Three separate databases: app data, simulated university, relayer jobs. | n/a |

### Communication rules that protect anonymity

1. **The vote never carries the student's identity.** The vote page doesn't use the login token.
   Requests to the relayer have no `Authorization` header and no cookies.
2. **The secret never leaves the browser.** Only the public *commitment* is sent during
   registration. Only a *proof* is sent when voting.
3. **The backend and the relayer are separate services with separate databases,** so a login
   record and a vote record are never stored together.
4. **The relayer adds a random delay of 2–20 seconds before submitting,** so the time a vote
   appears on-chain doesn't reveal when the student clicked "vote".
5. **The chain decides validity.** The backend and the relayer only pre-check; the contract
   enforces every rule.

## What each component knows

| | University ID | Identity commitment | Identity secret | Chosen candidate | Vote time |
| --- | --- | --- | --- | --- | --- |
| Student browser | ✔ | ✔ | ✔ | ✔ | ✔ |
| Backend | ✔ | ✔ (linked to the student, for registration) | ✘ | ✘ | ✘ |
| Relayer | ✘ | ✘ | ✘ | ✔ (inside the proof) | ✔ (job timestamps, never exposed) |
| Blockchain (public) | ✘ | ✔ (voter list) | ✘ | ✔ (public by design) | Block time only |

The link that would break anonymity is **student ↔ candidate**. No single component has it: the
backend knows who registered but never sees votes, and the relayer and the chain see votes but not
who cast them. The proof shows only that the voter is *one of* the registered commitments.

## Election lifecycle

```mermaid
stateDiagram-v2
    [*] --> Setup: contract deployed
    Setup --> Setup: addCandidate / addVoters (admin)
    Setup --> Open: openVoting(duration) (admin, at least 2 candidates and 1 voter)
    Open --> Open: castVote (anyone, normally the relayer)
    Open --> Closed: time runs out (automatic, no transaction)
    Open --> Closed: closeVoting() (admin, early close)
    Closed --> [*]: results are final

    note right of Setup
        Students register.
        Admin adds them to the voter group in batches.
    end note
    note right of Open
        Voter group and candidates are frozen.
        Votes are accepted until votingEndsAt.
    end note
```

## Ports and configuration

| Service | Default port | Configuration file | Key settings |
| --- | --- | --- | --- |
| Frontend (dev) | 5173 | `frontend/.env.local` | `VITE_BACKEND_URL`, `VITE_RELAYER_URL`, `VITE_CHAIN_ID`, `VITE_EXPLORER_URL` |
| Backend | 4000 | `backend/.env` | `MONGODB_URI`, `JWT_SECRET`, `RPC_URL`, `DEPLOYMENT_FILE`, `LOG_CHUNK_SIZE`, `RELAYER_MONITOR_TOKEN` |
| Relayer | 4001 | `relayer/.env` | `RPC_URL`, `RELAYER_PRIVATE_KEY`, `DEPLOYMENT_FILE`, `MONGODB_URI`, `MIN_BALANCE_ETH`, `RELAYER_MONITOR_TOKEN` |
| Contracts | n/a | Hardhat keystore | `SEPOLIA_RPC_URL`, `SEPOLIA_PRIVATE_KEY` |

`contracts/deployments/sepolia.json`, written by the deploy script, is how the backend and relayer
find the contract address and deploy block.
