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
- [Not an ordinary project](#not-an-ordinary-project)
- [How it compares with other approaches](#how-it-compares-with-other-approaches)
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

## Not an ordinary project

This is not a clone of an existing voting app, and not a classroom demo that only works on the
author's laptop. It is a **working election system** that is built to be used in real time:

- **A complete election lifecycle.** Registration, admin approval, the on-chain voter list, a timed
  voting window that opens and closes automatically, and public results. Nothing is mocked inside
  the voting path: real zero-knowledge proofs are generated in the browser and verified by a real
  smart contract.
- **Built for people who are not crypto users.** Students never install a wallet or hold ETH. They
  load a backup file, pick a candidate and vote. The relayer pays the fees.
- **Tested like a product.** 119 automated tests, including 21 end-to-end tests that drive a headless
  browser through real anonymous votes. It has also been run on the Sepolia testnet with MongoDB
  Atlas.
- **Ready to host.** Deployment config for Vercel and Render, a one-command public demo link, and a
  one-command reset for each new election ([docs/NEW-ELECTION.md](docs/NEW-ELECTION.md)).

What separates it from a prototype today is a short, honest list: real university login (SSO) in
place of the simulated one, and a mainnet or L2 deployment instead of a testnet. Both are listed in
[Status and limitations](#status-and-limitations) and the roadmap.

## How it compares with other approaches

Most published systems get one or two of the properties a university election needs. This project
was designed around six of them:

| Code | Property | Meaning |
| --- | --- | --- |
| C1 | Anonymous eligibility | A voter proves they are on the roll without revealing who they are |
| C2 | One vote each | Double voting is blocked by the protocol, not by trust |
| C3 | No wallet | Voters need no crypto account or funds |
| C4 | Identity kept apart | No single party can link a person to a ballot |
| C5 | Public check | Anyone can verify the result |
| C6 | Admin tools | Timed phases, approvals and monitoring for the people running the election |

| Approach | C1 | C2 | C3 | C4 | C5 | C6 |
| --- | --- | --- | --- | --- | --- | --- |
| Helios 2.0 (2009) | No: voters known to server | n/s | Yes | Partly: trustees decrypt | Yes | n/s |
| Estonian i-voting (2014) | n/s | n/s | Yes | n/s | No: not end-to-end verifiable | n/s |
| Voatz (2020) | n/s | n/s | Yes | Claimed; side channel found | No public security model | n/s |
| Swiss Post (2019) | n/s | n/s | Yes | Verifiable shuffle | Broken by trapdoor | n/s |
| Pakistan iVOTE | n/s | Registration per voter | Yes | No: no ballot secrecy | No audit trail | n/s |
| Open Vote Network (2017) | n/s | Enforced by contract | **No**: Ethereum accounts | Yes, unless all others collude | Yes | Small scale |
| ElectAnon (2023) | Yes: Semaphore | Implied by Semaphore | n/s | Yes | Yes | Timed phases |
| MACI | n/s | Unique key each | **No**: Ethereum key | Yes: coordinator decrypts | Yes | Run by operator |
| zkVoting (2024) | n/s | n/s | n/s | Yes | Yes | n/s |
| **This system** | **Yes** | **Yes** | **Yes** | **Yes, within the protocol** | **Yes** | **Yes** |

*n/s = not stated in the source consulted. No entry was filled in from other knowledge. The full
comparison is in Chapter 2 of the thesis.*

**What the table shows**

- **Easier to use.** Helios, Estonian i-voting and Voatz need no wallet, but they don't give anonymous
  eligibility or a public check. The blockchain systems (Open Vote Network, MACI) give a public
  check, but make every voter hold an Ethereum account. This system is the only one that has no
  wallet for the voter *and* a public check.
- **More efficient to run.** Eligibility is one Semaphore proof, built in the browser and checked
  by the contract. There is no per-voter key ceremony, no trustee decryption round and no
  coordinator to wait for, so an election needs only the contract, the relayer and the backend.
- **More secure where it counts.** Eligibility, one-vote-each and identity separation are enforced
  by the protocol, not by trusting an operator. The backend knows who registered but never sees
  votes. The relayer and the chain see votes but not voters. Compare that with Helios (the server
  knows the voters), MACI (the coordinator can decrypt), or Voatz (a side channel was found).

**Where it is honest about its limits.** Ballots here are public on-chain; only the voter is
hidden. Helios and MACI already offer ballot secrecy and this system does not yet. That is the
planned next step, not a hidden gap (see below).

### Room to grow: ballot secrecy and larger elections

The design leaves room for the features that bigger elections need:

- **Ballot secrecy.** The roadmap includes encrypted ballots with [MACI](docs/ROADMAP.md), which
  also adds coercion resistance. This would address the main weakness in the comparison above.
- **Bigger electorates.** Voters are a Semaphore group, and Semaphore is built for large groups. Batch
  uploads of voters, one contract per election, and deploying to a low-fee network are the main
  steps from one university to many.
- **Voting stays simple.** Ballot secrecy changes what happens *behind* the vote, not what the
  voter does. The relayer pays fees today and can keep doing so, so a voter would still just load
  their identity, choose, and submit, with no wallet and no sign-in. The aim is that stronger
  privacy does not make voting harder.

These are plans, not shipped features, and the claims in this README about the current system
are limited to what is implemented and tested.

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

Demo students are `S1` to `S12` (not case-sensitive), password `demo123`.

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
