# University Anonymous E-Voting

**Blockchain voting for university elections, where every vote is counted publicly but no one can
tell who cast it.**

Students prove they are eligible with a [Semaphore](https://semaphore.pse.dev/) zero-knowledge
proof, without revealing which student they are. Votes are counted by a smart contract on Ethereum,
so anyone can verify the result. A relayer pays the transaction fees, so students never need a
crypto wallet or ETH.

![License: MIT](https://img.shields.io/badge/license-MIT-blue)
![Node.js 22.22+](https://img.shields.io/badge/node-%E2%89%A522.22-339933)
![Solidity 0.8.28](https://img.shields.io/badge/solidity-0.8.28-363636)
![Semaphore v4](https://img.shields.io/badge/semaphore-v4-6e56cf)
![Network: Sepolia](https://img.shields.io/badge/network-Sepolia%20testnet-627eea)

> A BSCS final-year project. University login is **simulated** with demo accounts, and the system
> runs on the Sepolia **testnet**. See [Status and limitations](#status-and-limitations).

<p align="center">
  <img src="docs/images/vote-choose.png" alt="Choosing a candidate on the anonymous voting page" width="720">
</p>

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [Running an election](#running-an-election)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Status and limitations](#status-and-limitations)
- [Roadmap and contributing](#roadmap-and-contributing)

## Features

**For students**
- Sign in with university credentials (simulated). Eligibility is checked against university
  records.
- Create a private **voting identity** in the browser. Only a public fingerprint (the *commitment*)
  is sent to the university.
- A guided backup step: the student must save their identity and prove the backup works before
  registering.
- **Vote without signing in.** The browser generates a zero-knowledge proof locally, and a relayer
  submits it.
- Live countdown, transaction status, and publicly verifiable results.

**For administrators**
- Review and approve registrations. Block students when needed.
- Add approved students to the on-chain voter list in **shuffled batches**, signed with MetaMask.
- Add candidates and **open voting for a chosen duration** (10 minutes, 1 hour, 24 hours or
  custom). Voting **closes automatically**, or can be closed early.
- Monitor the relayer and every vote transaction, without seeing who voted.

**Guarantees enforced by the smart contract**
- Only registered students can vote, and each can vote **once** (Semaphore nullifiers).
- Votes can't be altered: the candidate is sealed inside the proof.
- No votes after the deadline. Results are read from the chain, not from a university database.

## Screenshots

| | |
| --- | --- |
| ![Home page](docs/images/home.png) **Home:** election status and countdown | ![Identity wizard](docs/images/register-identity.png) **Registration:** create and back up a voting identity |
| ![Choosing a candidate](docs/images/vote-choose.png) **Voting:** no sign-in, proof generated on the device | ![Vote recorded](docs/images/vote-recorded.png) **Confirmation:** recorded on-chain, identity not revealed |
| ![Results](docs/images/results.png) **Results:** final, read from the contract | ![Admin overview](docs/images/admin-overview.png) **Admin:** controls, relayer health, timer |
| ![Opening voting](docs/images/admin-open-voting.png) **Admin:** choose how long voting stays open | ![Transactions](docs/images/admin-transactions.png) **Admin:** vote transaction status |

## How it works

```mermaid
flowchart LR
    S["Student browser<br/>identity + ZK proof"] -->|"login, register commitment<br/>(JWT)"| B["Backend<br/>Express + MongoDB"]
    S -->|"proof only<br/>(no login token)"| R["Relayer<br/>pays gas"]
    A["Admin browser<br/>+ MetaMask"] -->|"approvals, batches"| B
    A -->|"addVoters, openVoting,<br/>closeVoting"| C
    R -->|"castVote(proof)"| C["AnonymousVoting<br/>(Sepolia)"]
    C -->|"verify proof,<br/>block double votes"| SEM["Semaphore v4"]
    B -.->|"read-only"| C
```

1. **Register.** A student signs in and creates a Semaphore identity in the browser. Only its public
   commitment goes to the backend. An admin approves it and adds it to the on-chain voter group.
2. **Vote.** On the voting page, with no sign-in, the student loads their identity backup and picks
   a candidate. The browser builds a proof that says *"I am one of the registered voters, and this
   is my one vote"*, without saying which voter. The relayer submits it.
3. **Count.** The contract checks the proof, the deadline and the *nullifier* (which stops double
   voting), then counts the vote. Anyone can read `getResults()`.

**No single component can link a student to their vote.** The backend knows who registered but
never sees votes. The relayer and the blockchain see votes but not who cast them. More detail:
[architecture](docs/01-architecture.md) · [sequence diagrams](docs/03-sequence-diagrams.md) ·
[flowcharts](docs/04-flowcharts.md).

### Tech stack

| Layer | Technology |
| --- | --- |
| Smart contracts | Solidity 0.8.28, Hardhat 3, OpenZeppelin 5, Semaphore 4.14.5 |
| Zero-knowledge proofs | Semaphore identity, group and proof libraries (Groth16, snarkjs) |
| Backend and relayer | Node.js 22.22+ (TypeScript, run directly), Express 5, zod, ethers 6, jose |
| Database | MongoDB Atlas |
| Frontend | React 19, React Router 8, Vite 8, ethers 6, MetaMask (admin only) |
| Network | Ethereum Sepolia testnet |
| Testing | Hardhat + Mocha, `node:test`, Vitest, mongodb-memory-server, Playwright (headless Edge/Chrome) |

## Quick start

**Requirements:** Node.js 22.22 or later, and Microsoft Edge or Google Chrome for the browser
tests.

```bash
git clone <this repository>
cd <repository folder>
npm install

# Run the whole system on a local blockchain and drive it in a headless browser:
npm run e2e
```

`npm run e2e` starts a local chain, deploys the contract, starts the backend and relayer, and
casts real anonymous votes through the UI. If it passes, everything works on your machine.

To use the system yourself, locally or on Sepolia with MongoDB Atlas, follow
**[docs/SETUP.md](docs/SETUP.md)**. In short:

| Step | Command |
| --- | --- |
| Configure | Copy each `.env.example` to `.env` (`backend/`, `relayer/`) and `frontend/.env.example` to `frontend/.env.local` |
| Deploy the contract | `npm run deploy:sepolia -w @uni-voting/contracts` |
| Demo student accounts and an admin | `npm run seed:university -w @uni-voting/backend` and `npm run create-admin -w @uni-voting/backend -- admin` |
| Start | `npm start -w @uni-voting/backend` · `npm start -w @uni-voting/relayer` · `npm run dev -w @uni-voting/frontend` |

Demo students are `BCS-2022-001` to `BCS-2022-012`, password `Student@2026`.

## Running an election

Each election uses its own contract. To clear out test runs and start a fresh election (for example,
before a demo):

```bash
npm run new-election -- --name "Student Council Election 2026"
```

This deploys a new contract and clears the old election's registrations and vote jobs. Students and
admin accounts are kept. **[docs/NEW-ELECTION.md](docs/NEW-ELECTION.md)** has the full checklist,
the steps after deployment, and a 15-minute demo plan for supervisors.

## Project structure

```
.
├── contracts/   Solidity contract, deploy and seed scripts, Hardhat tests with real ZK proofs
├── backend/     Express API: simulated university login, registration, admin, public election data
├── relayer/     Express service: receives vote proofs, submits them on-chain, pays the gas
├── frontend/    React app: student pages, anonymous voting, results, admin area
├── scripts/     e2e.mjs (full local test run), new-election.mjs
└── docs/        Architecture, diagrams, setup guide, roadmap, screenshots
```

It's an npm workspaces monorepo: run every command from the root.

| Command | What it does |
| --- | --- |
| `npm run test:contracts` | 18 contract tests, including the voting timer |
| `npm run test:relayer` | 43 relayer tests (job stores tested on real MongoDB in memory) |
| `npm run test:backend` | 27 backend tests |
| `npm test -w @uni-voting/frontend` | 10 frontend unit tests |
| `npm run e2e` | 21 end-to-end tests: local chain, real services, headless browser |
| `npm run new-election -- --name "..."` | Start a fresh election |
| `npm run demo:public` | Run the system with a public link for phones ([guide](docs/DEPLOYMENT.md)) |

## Documentation

| Document | Contents |
| --- | --- |
| [Architecture](docs/01-architecture.md) | Components, communication, what each part knows, the election lifecycle |
| [Module dependencies](docs/02-module-dependencies.md) | Packages and source modules |
| [Sequence diagrams](docs/03-sequence-diagrams.md) | Login, registration, voter list, voting, closing |
| [Process flowcharts](docs/04-flowcharts.md) | Every check, and the error each failure produces |
| [Component reference](docs/COMPONENTS.md) | Contract rules, relayer pipeline, backend endpoints, frontend pages |
| [Setup, testing and deployment](docs/SETUP.md) | Local and Sepolia setup, configuration, troubleshooting |
| [Starting a new election](docs/NEW-ELECTION.md) | Reset for a demo or a real vote |
| [Hosting a demo](docs/DEPLOYMENT.md) | A public link from your laptop (`npm run demo:public`), or Vercel + Render |
| [Roadmap](docs/ROADMAP.md) | Missing features and ideas for contributors |

## Status and limitations

**Working:** the full flow is tested end to end on a local chain: registration, the voter list,
anonymous voting through the relayer, the voting timer, and results. The system has also been run
on Sepolia with MongoDB Atlas. The admin's MetaMask transactions are checked by hand (they aren't
automated).

**By design, this prototype does not:**
- **encrypt ballots:** choices are public on-chain; only the voter is hidden
- **resist coercion:** a voter could prove how they voted
- **recover lost identities:** a lost backup means no vote in that election
- **hide network metadata:** IP addresses and timing could still link requests
- **spread admin power:** a single admin key manages the election (it can't change votes)

See [SECURITY.md](SECURITY.md) for the full list and how to report problems.

## Roadmap and contributing

Missing features and ideas are listed in **[docs/ROADMAP.md](docs/ROADMAP.md)**, sorted by size,
with good first issues. Examples include several elections per deployment, real university SSO,
encrypted ballots (MACI), Docker deployment and automated MetaMask tests.

Contributions are welcome. Please read **[CONTRIBUTING.md](CONTRIBUTING.md)**, especially the
privacy rules, before opening a pull request.

## Acknowledgements

- [Semaphore](https://semaphore.pse.dev/) by Privacy & Scaling Explorations, for zero-knowledge
  group membership
- [Hardhat](https://hardhat.org/), [ethers](https://ethers.org/),
  [OpenZeppelin](https://www.openzeppelin.com/)

## License

[MIT](LICENSE)
