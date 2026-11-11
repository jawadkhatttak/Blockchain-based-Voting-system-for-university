# Roadmap and ideas for contributors

This project is a working prototype: one election per contract, a simulated university login, and
an Ethereum testnet. Below are the features that are missing or would make it stronger, grouped by
area. Each has a rough size and a short note on where to start.

**Size:** 🟢 small (a day or less) · 🟡 medium (a few days) · 🔴 large (a project in itself)

Want to work on one? Open an issue first so we can agree on the approach; see
[CONTRIBUTING.md](../CONTRIBUTING.md).

## Good first issues

| Feature | Size | Where to start |
| --- | --- | --- |
| **Verify the contract source on Etherscan** automatically after `deploy:sepolia` | 🟢 | `contracts/scripts/deploy.ts`; Hardhat's `verify` plugin is already configured in `hardhat.config.ts`. Needs `ETHERSCAN_API_KEY`. |
| **Candidate photos** on the vote and results pages | 🟢 | Add an image URL to `candidateProfiles` (`backend/src/routes/admin.ts`, `frontend/src/admin/ElectionSettings.tsx`). |
| **CSV export of results** on the Results page | 🟢 | `frontend/src/pages/Results.tsx`; the data is already loaded. |
| **Dark-mode screenshots and polish** | 🟢 | `frontend/src/styles.css` already has dark tokens. |
| **Show the relayer wallet balance** on the admin Overview | 🟢 | Add it to the relayer's `/health` (`relayer/src/server.ts`) and display it in `admin/Overview.tsx`. |
| **Urdu / multi-language interface** | 🟡 | Extract the strings in `frontend/src/pages` and `admin/` into a translation file. |

## Elections

| Feature | Size | Notes |
| --- | --- | --- |
| **Several elections without redeploying** (an election factory) | 🔴 | Today each election is a new contract (`npm run new-election`). A factory contract could create elections, each with its own Semaphore group and scope. The backend and frontend would then need an election ID in their routes and data. |
| **Scheduled opening** (open automatically at a set time) | 🟡 | The contract already closes on time. Opening could work the same way, with an `opensAt` timestamp checked in `castVote`. |
| **Multi-seat and ranked-choice ballots** | 🔴 | The candidate choice is the proof's `message`. Encode a ranking or a set of choices into it, and change the tally in `AnonymousVoting.sol`. |
| **Several positions on one ballot** (president, secretary, …) | 🟡 | One Semaphore scope per position, so a voter gets one nullifier per position. |
| **Admin can extend the voting time** | 🟢 | Add `extendVoting(newEnd)` (only later, never earlier) and a button in Overview. Consider whether students would trust a moving deadline. |

## Identity and login

| Feature | Size | Notes |
| --- | --- | --- |
| **Real university SSO** (OIDC, SAML or CAS) | 🟡 | Implement `UniversityProvider` (`backend/src/university/provider.ts`) against the university's system. The rest of the backend doesn't change. |
| **Import an eligibility list (CSV)** instead of relying on the university at login | 🟢 | A new admin endpoint and page. Useful for elections limited to one department or year. |
| **Safer identity backup** (a passkey-encrypted backup, or a QR code for the phone) | 🟡 | `frontend/src/lib/identityBackup.ts`. The secret must still never reach the server unencrypted. |
| **Identity recovery** | 🔴 | Deliberately out of scope (see the no-recovery policy). Social recovery, or replacing a member before voting opens using Semaphore's `updateMember`, would need careful design so it can't be abused to vote twice. |

## Privacy and security

| Feature | Size | Notes |
| --- | --- | --- |
| **Encrypted ballots, coercion resistance** | 🔴 | Today choices are public and only the voter is hidden. Look at [MACI](https://maci.pse.dev/) (also from PSE) for encrypted, receipt-free voting. |
| **Batch votes in the relayer** (send several votes in one transaction) | 🟡 | Hides timing better than the random delay. `relayer/src/submitter.ts`; the contract would need a `castVotes(proofs[])`. |
| **Several independent relayers** | 🟡 | So that no single operator can delay or censor votes. The frontend would try a list of relayers. Anyone can already call `castVote` directly. |
| **Multisig admin** (for example a Safe wallet) | 🟢 | Transfer contract ownership to a Safe. The MetaMask flow in `frontend/src/lib/wallet.ts` would propose transactions instead. |
| **Admin audit log** | 🟢 | Record approvals, rejections, blocks and batches with the admin name in a `audit_log` collection, and show it in the admin area. |
| **Independent security review of the contract** | 🟡 | Run Slither, add fuzz/invariant tests (Hardhat 3 supports Solidity tests), and ask for a peer review. |
| **Shared rate-limit storage** (Redis) | 🟢 | Needed if the backend or relayer runs on more than one server; `express-rate-limit` supports external stores. |

## Operations

| Feature | Size | Notes |
| --- | --- | --- |
| **Docker Compose** for the whole stack | 🟡 | Backend, relayer, frontend (built, served by nginx), and optionally a local chain and MongoDB. |
| **Hosted deployment guide** (Render, Railway, Vercel, …) | 🟡 | Set `TRUST_PROXY` behind a proxy, set `CORS_ORIGINS` to the real domain, and serve over HTTPS. |
| **Alerts** when the relayer is low on funds or votes get stuck | 🟢 | The data is already there (`/health`, `stuck` jobs); send an email or webhook. |
| **Mainnet or L2 deployment** (Optimism, Base, Arbitrum…) | 🟡 | Semaphore is deployed on several L2s, where gas is far cheaper. Add the network to `hardhat.config.ts` and the deploy script. |

## Testing

| Feature | Size | Notes |
| --- | --- | --- |
| **Automate the MetaMask steps** in the browser tests | 🟡 | Tools such as Synpress drive MetaMask. Today `addCandidate`, `addVoters`, `openVoting` and `closeVoting` through the UI are checked by hand. |
| **Load test** with hundreds of voters | 🟡 | Measure proof time on phones, relayer throughput, and voter-group sync time with many members. |
| **Accessibility audit** | 🟢 | Run axe or Lighthouse on every page; fix contrast, labels and keyboard navigation. |
