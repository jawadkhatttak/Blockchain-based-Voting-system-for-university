# Setup, testing and deployment

How to install, test and run the system locally and on Sepolia. To start a fresh election on an
existing setup, see [NEW-ELECTION.md](NEW-ELECTION.md).

## Prerequisites

- Node.js 22.22 or later, and npm. React Router 8 requires 22.22. The relayer and backend run `.ts`
  files directly using Node's built-in type stripping, so there's no build step.
- For the browser tests: Microsoft Edge or Google Chrome. They are found automatically; otherwise
  set `BROWSER_PATH`.
- Internet access the first time you run the tests. Semaphore downloads its circuit files (about
  3 MB) into your temp folder.

## Install and test

This is an npm workspaces monorepo. Run everything from the repository root.

```bash
npm install
npm run test:contracts     # 18 Hardhat tests with real ZK proofs (including the voting timer)
npm run test:relayer       # 43 relayer unit tests (fake chain; job stores tested on real MongoDB in memory)
npm run test:backend       # 26 backend unit tests (real MongoDB in memory, fake chain)
npm test -w @uni-voting/frontend   # 10 frontend unit tests (identity backup, voter group, countdown)
npm run e2e                # full local run, see below
```

The first backend test run downloads a MongoDB binary (about 780 MB) and caches it in
`node_modules/.cache/mongodb-memory-server`.

The contract tests cover admin access control, phase rules, a valid relayed vote, double voting,
non-members, wrong scope, invalid candidates, a tampered candidate, and voting after close.

`npm run e2e`:

1. Starts a local Hardhat node.
2. Deploys the contract.
3. Seeds three demo candidates and five demo voters (`demo-voter-1` … `demo-voter-5`).
4. Checks that the backend's chain reader rebuilds the voter group with the correct on-chain root.
5. Starts the **real** backend server, with the demo-university seed and admin scripts.
6. Starts the **real** relayer server and casts votes using real proofs.
7. Builds the frontend and drives it in **headless Edge or Chrome**. It covers:
   - student sign-in
   - an anonymous vote from an uploaded backup file, with the proof generated in the browser
   - a check that the relayer request carries no session
   - a refused double vote
   - a refused unregistered identity
   - the results page
   - every admin page, including editing election details

It checks that the on-chain tally matches the votes, that a resubmitted vote isn't counted twice,
and that non-members and tampered ballots are rejected. Ports 8545, 4000, 4001, 4911, 4912, 5173 and
5174 must be free. Set `SCREENSHOTS_DIR=<folder>` to save screenshots of the main screens.

## Run the whole system locally by hand

This runs the full registration → batch → vote flow in your own browser.

```bash
# terminal 1: local chain
npm run node -w @uni-voting/contracts

# terminal 2: deploy and add demo candidates (the election stays in Setup)
npm run deploy:localhost -w @uni-voting/contracts
npm run seed:localhost:setup -w @uni-voting/contracts
```

**Backend.** Create `backend/.env` from `.env.example` and set:

- `MONGODB_URI`: Atlas, or any MongoDB
- `JWT_SECRET`
- `RPC_URL=http://127.0.0.1:8545`
- `DEPLOYMENT_FILE=../contracts/deployments/localhost.json`
- `EXPECTED_CHAIN_ID=31337`

Then run:

```bash
npm run seed:university -w @uni-voting/backend          # demo students BCS-2022-001 … password Student@2026
npm run create-admin -w @uni-voting/backend -- admin    # prints a generated password once
npm start -w @uni-voting/backend                        # terminal 3
```

**Relayer.** Create `relayer/.env` with:

- `RPC_URL=http://127.0.0.1:8545`
- `DEPLOYMENT_FILE=../contracts/deployments/localhost.json`
- `EXPECTED_CHAIN_ID=31337`
- `STORE=memory`
- `RELAYER_PRIVATE_KEY`: Hardhat's dev account **#1** key, which `npx hardhat node` prints

Then run `npm start -w @uni-voting/relayer` (terminal 4).

**Frontend.** Run `npm run dev -w @uni-voting/frontend` (terminal 5) and open
http://localhost:5173.

**MetaMask (admin).** Import Hardhat's dev account **#0**, which deployed the contract and owns the
election, using the private key that `npx hardhat node` prints. Then connect from the admin
Overview page; the app offers to add the local network. If you restart the node, clear MetaMask's
activity data for that account (Settings → Advanced), or its stale nonce makes transactions fail.

**Walkthrough:**

1. A student signs in, creates an identity, saves the backup and submits it.
2. The admin approves it under **Registrations**.
3. Under **Voter list**, the admin prepares a batch, submits it with MetaMask, and the page syncs.
4. On **Overview**, the admin opens voting.
5. The student votes on `/vote` using the backup file.
6. Results appear on `/results`.

`npm run seed:localhost` (without `:setup`) adds five demo voters and opens voting immediately for
24 hours (set `SEED_VOTING_SECONDS` to change it);
the automated tests use it. The demo backup for voter *n* is `new Identity("demo-voter-n")`.

## Deploy to Sepolia

1. Get an RPC URL from a provider such as Alchemy or Infura. Fund a **dedicated** deployer wallet
   with Sepolia ETH from a faucet.
2. Store the secrets in Hardhat's encrypted keystore. Never commit them.

   ```bash
   cd contracts
   npx hardhat keystore set SEPOLIA_RPC_URL
   npx hardhat keystore set SEPOLIA_PRIVATE_KEY
   ```

   You can also set them as environment variables with the same names.

3. Deploy:

   ```bash
   # optional:  ELECTION_NAME="Student Council 2026"  ADMIN_ADDRESS=0x...
   npm run deploy:sepolia
   ```

   The script uses Semaphore's official Sepolia deployment. The address comes from
   `@semaphore-protocol/utils`, currently `0xC10E5102A2Cc077BE3B9740Fc0Ad7e27Ff8E0245`. The
   script writes `contracts/deployments/sepolia.json` with the contract address, deploy block,
   group ID and scope. The relayer, backend and frontend will read this file.

`npm run deploy:local` runs the same script against an in-memory Hardhat network as a smoke test.

## After redeploying

A new contract starts a new election: a new address, an empty voter group, and no votes. The
easiest way to deploy and clean up in one step is `npm run new-election`; see
[NEW-ELECTION.md](NEW-ELECTION.md).

The backend refuses to start if its database still holds registrations for the old contract. To
clear the old election data by hand:

```bash
npm run reset:election -w @uni-voting/backend -- --confirm   # registrations, batches, election details
npm run reset:jobs -w @uni-voting/relayer -- --confirm       # relayer vote jobs (optional)
```

Student records and admin accounts are kept, but students must register again for the new
election.

## Run the relayer against Sepolia

1. Create a **separate** relayer wallet. Fund it with a small amount of Sepolia ETH. Don't reuse
   the admin wallet.
2. In `relayer/.env`, set:
   - `RPC_URL` and `RELAYER_PRIVATE_KEY`
   - `DEPLOYMENT_FILE=../contracts/deployments/sepolia.json` (or `VOTING_CONTRACT_ADDRESS`)
   - `EXPECTED_CHAIN_ID=11155111`
   - `STORE=mongo`, `MONGODB_URI` (your Atlas connection string) and `MONGODB_DB=relayer`
   - `CORS_ORIGINS`: your frontend's URL
3. Start it with `npm start -w @uni-voting/relayer`.

## Run the backend against Sepolia and Atlas

In `backend/.env`, set:

- `MONGODB_URI` (Atlas), `MONGODB_DB=voting_app` and `MOCK_UNIVERSITY_DB=mock_university`. These
  must be different from the relayer's database.
- A long random `JWT_SECRET`
- `RPC_URL` and `DEPLOYMENT_FILE=../contracts/deployments/sepolia.json`
- `EXPECTED_CHAIN_ID=11155111`
- `LOG_CHUNK_SIZE`: the largest `eth_getLogs` block range your RPC plan allows (10 on Alchemy's
  free plan)
- `RELAYER_URL` and `RELAYER_MONITOR_TOKEN`: the same token as in `relayer/.env`, for the admin
  Transactions page

Then run `seed:university` and `create-admin` once, and start the backend with
`npm start -w @uni-voting/backend`.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `MongoServerSelectionError … SSL alert number 80` (or `tlsv1 alert internal error`) | Atlas is refusing your IP address. Your IP probably changed. In Atlas: **Security → Network Access → Add Current IP Address**, wait until it shows *Active*, and try again. Turn off any VPN. |
| The voter group or vote page fails with `server response 400` from the RPC | Your RPC plan limits `eth_getLogs` ranges. Set `LOG_CHUNK_SIZE=10` in `backend/.env` (Alchemy's free plan). |
| `RELAYER_PRIVATE_KEY: must be a 32-byte hex private key` | You pasted a wallet **address** (40 hex characters). Use the account's **private key** (64 hex characters). In MetaMask: Account details → Show private key. |
| The backend says `This database holds election data for contract …` | The database belongs to an older deployment. Run `npm run reset:election -w @uni-voting/backend -- --confirm`, or use `npm run new-election`. |
| The relayer's `/health` says *not accepting votes* | The relayer wallet is below `MIN_BALANCE_ETH`, or the RPC is unreachable. Send it Sepolia ETH, or check `RPC_URL`. |
| MetaMask transactions fail on a local chain after restarting `hardhat node` | MetaMask remembers the old nonce. Settings → Advanced → **Clear activity tab data** for that account. |
| The admin page shows *Not the owner* | MetaMask is on a different account than the one that deployed the contract. Switch accounts. |
| The first test run is slow | It downloads Semaphore's circuit files (about 3 MB) and, for backend tests, a MongoDB binary (about 780 MB, cached once). |
