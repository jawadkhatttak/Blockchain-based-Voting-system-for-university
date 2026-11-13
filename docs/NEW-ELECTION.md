# Starting a new election

Use this when you want a clean election: after testing, before a demo to your supervisor, or for a
real vote. Each election has **its own smart contract**, so starting a new one means deploying a new
contract and clearing the old election's data from the databases.

| Kept | Removed |
| --- | --- |
| Admin accounts | Registrations (students must register again) |
| Student records (cached from the university) | Voter-list batches |
| Mock university accounts and passwords | Election details (description, dates, candidate bios) |
| Your `.env` settings | Relayer vote jobs (shown on the admin Transactions page) |
| The old contract and its votes stay on the blockchain, but nothing uses them any more | |

Old identity backup files **won't work** in the new election. Each election has its own voter group.

## Before you start

- [ ] **Stop the backend and the relayer.** Press `Ctrl+C` in their terminals. The command checks
      this. The frontend can keep running.
- [ ] **Admin wallet has Sepolia ETH.** About 0.007 ETH for the deployment, plus some for adding
      candidates and voters later. Check the balance in MetaMask.
- [ ] **Relayer wallet has Sepolia ETH.** It stops accepting votes below
      `MIN_BALANCE_ETH` in `relayer/.env` (0.02 ETH by default; you can lower it, e.g. to 0.005).
- [ ] **You know your Hardhat keystore password.** The one you set with
      `npx hardhat keystore set ...`.
- [ ] **You've chosen the election name.** It's stored on-chain and can't be changed later.

## Run it

From the project folder:

```bash
npm run new-election -- --name "Student Council Election 2026"
```

The command:

1. Shows what it will do and asks you to type `yes`.
2. Deploys the new contract. Enter your keystore password when Hardhat asks for it. The new address
   is written to `contracts/deployments/sepolia.json`, which the backend and relayer read
   automatically.
3. Clears the old registrations, batches and election details from the backend database.
4. Clears the relayer's old vote jobs.
5. Prints the next steps.

| Option | Meaning |
| --- | --- |
| `--name "..."` | Election name (required) |
| `--network localhost` | Use a local Hardhat chain instead of Sepolia (for practice) |
| `--keep-jobs` | Don't clear the relayer's vote jobs |
| `--yes` | Skip the confirmation question |

## After it finishes: set up the election

1. **Start the services again**, each in its own terminal:
   ```bash
   npm start -w @uni-voting/backend
   npm start -w @uni-voting/relayer
   npm run dev -w @uni-voting/frontend
   ```
   Refresh the website. The home page shows the new name with the status **Registration**.
2. **Add candidates.** Sign in at **Administration** (footer link). On **Overview**, click
   **Connect MetaMask**, using the account that deployed the contract, then add each candidate.
   Each one is a MetaMask transaction.
3. **(Optional) Election details.** Add a description and candidate bios.
4. **Students register.** Each student signs in, creates a voting identity, **saves the backup
   file**, verifies it and submits.
5. **Approve and add voters.** On **Registrations**, select the students and click **Approve**. On
   **Voter list**, click **Prepare batch**, then **Submit with MetaMask**. The page syncs with the
   blockchain afterwards.
6. **Open voting.** On **Overview**, choose a duration (10 minutes, 1 hour, 24 hours or custom) and
   click **Open voting**. Registration closes at this point.
7. **Students vote** on the **Vote** page with their backup file. No sign-in is needed.
8. **Results.** Voting closes by itself when the time is up (or click **Close voting early**). The
   **Results** page then shows the final count.

## Running a demo for your supervisor

A plan that fits into about 15 minutes:

| When | What to do |
| --- | --- |
| Day before | Run `npm run new-election -- --name "FYP Demo Election"`. Add 2–3 candidates. Check both wallets have Sepolia ETH. |
| Before the meeting | Register 2–3 demo students yourself (`BCS-2022-001`, `BCS-2022-002`, … password `Student@2026`), approve them and add them to the voter list. Keep their backup files ready. Use a **private/incognito window per student**, so their sessions don't mix. |
| In the meeting | 1. Show the home page and the **"How your privacy is protected"** section. 2. Register one more student live to show the identity wizard and backup. 3. Add them to the voter list (approve, batch, MetaMask). 4. Open voting for **10 minutes**. 5. Vote as two or three students. 6. Show the **Transactions** page and a transaction on [Sepolia Etherscan](https://sepolia.etherscan.io). 7. Try to vote twice with the same backup: it is refused. 8. Close voting early, or let the timer run out, and show **Results**. |

Things that impress examiners:

- The vote request goes to the relayer **without the login token**. Open the browser's developer
  tools (`F12`) → **Network** and show it.
- The results come **from the blockchain**. The Results page links the contract on Etherscan.
- A second vote with the same identity is rejected by the **contract itself**, not only by the
  website.

## If something fails

| Problem | What to do |
| --- | --- |
| "The backend or relayer is still running" | Stop both with `Ctrl+C`, then run the command again. |
| Deployment fails: insufficient funds | Get Sepolia ETH from a faucet for the admin wallet, then run the command again. |
| Wrong keystore password | Run the command again. Nothing was changed. |
| Deployment succeeded but a later step failed | Fix the problem (often Atlas network access: see the main README), then run the remaining steps by hand, shown below. Don't deploy again. |
| The backend says "This database holds election data for contract …" | The database still has the old election. Run the reset commands below. |
| A warning about `VOTING_CONTRACT_ADDRESS` in a `.env` file | Delete that line, so the services use the deployment file. |

Remaining steps by hand, after a successful deployment:

```bash
npm run reset:election -w @uni-voting/backend -- --confirm
npm run reset:jobs -w @uni-voting/relayer -- --confirm
```

## Practising locally first

You can rehearse the whole thing on a local chain, at no cost:

```bash
npm run node -w @uni-voting/contracts                      # terminal 1: local blockchain
npm run new-election -- --name "Practice" --network localhost
```

Point `backend/.env` and `relayer/.env` at the local chain first (see
[SETUP.md](SETUP.md#run-the-whole-system-locally-by-hand)).
