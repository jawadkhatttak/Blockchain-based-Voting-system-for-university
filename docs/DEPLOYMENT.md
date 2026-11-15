# Hosting a demo

Two ways to let supervisors and examiners open the prototype on their own phones, on any network:

| | Option 1: public link from your laptop | Option 2: cloud hosting |
| --- | --- | --- |
| Command / setup | `npm run demo:public` | Vercel + Render accounts |
| Account or card needed | **No** | Render asks for a card, even for its free plan |
| Address | new `https://….trycloudflare.com` each run | permanent |
| Laptop must stay on | yes | no |

Both are **demonstration deployments**: Sepolia testnet, simulated university accounts. Neither is a
production university deployment; see the thesis's path-to-production section and
[ROADMAP.md](ROADMAP.md) for that.

## Option 1: public link from your laptop (no account, no card)

This runs the system on your computer exactly as usual and opens a free
[Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)
to it, so it gets a public HTTPS address.

**One-time setup:** download `cloudflared-windows-amd64.exe` from
[Cloudflare's releases page](https://github.com/cloudflare/cloudflared/releases/latest), rename it
to `cloudflared.exe` and put it in `%USERPROFILE%\.local\bin` (create the folder if needed). On
macOS or Linux, install `cloudflared` with your package manager. Your normal `backend/.env`,
`relayer/.env` and `frontend/.env.local` (Sepolia settings) are used as they are.

**Each time:** stop any backend, relayer or frontend you started yourself, then from the repository
root run:

```bash
npm run demo:public
```

It builds the site, starts the backend and relayer, and prints a box like this:

```
================================================================
  Public demo address (works on any phone or network):

    https://some-random-words.trycloudflare.com
...
```

Open that address on any phone. Stop everything with **Ctrl+C**.

How it works: the site is served on port 5173 and forwards `/api/…` to the backend and
`/relayer/…` to the relayer, so a single public address serves everything and no CORS or URL
settings need changing. The services are told they're behind two local proxies (`TRUST_PROXY=2`),
so their rate limits still see each visitor separately.

Things to know:
- The address is **new every run**. Start it before the presentation and share the address then.
- Your laptop must stay on and online; if it sleeps, the link stops working.
- Quick tunnels are free and meant for testing and demos, with no uptime guarantee. Keep the local
  setup (`localhost:5173`) as a backup.
- The admin pages need MetaMask, so use the admin area on the laptop (`http://localhost:5173` or
  the public address). Students can use phones.

## Option 2: cloud hosting (Vercel + Render)

| Part | Host | Plan | URL you'll get |
| --- | --- | --- | --- |
| Frontend (React) | **Vercel** | Hobby (free) | `https://<project>.vercel.app` |
| Backend (Express) | **Render** | Free web service | `https://uni-voting-backend.onrender.com` (or similar) |
| Relayer (Express) | **Render** | Free web service | `https://uni-voting-relayer.onrender.com` (or similar) |
| Database | MongoDB Atlas | your existing cluster | — |
| Blockchain | Ethereum Sepolia | your existing contract | — |

The repository already contains the configuration: [`render.yaml`](../render.yaml) for the two
Render services and [`frontend/vercel.json`](../frontend/vercel.json) for Vercel.

### Before you start

- [ ] **Push the latest code to GitHub** (`git push`). Both hosts deploy from your GitHub
      repository, including `contracts/deployments/sepolia.json`, which tells them the contract
      address.
- [ ] **Have these values ready** (from your local `.env` files; don't paste them anywhere else):
      - Atlas connection string (`MONGODB_URI`)
      - Alchemy Sepolia URL (`RPC_URL`)
      - Relayer private key (`RELAYER_PRIVATE_KEY`)
      - The backend's database name (`MONGODB_DB`, e.g. `University-Election`)
- [ ] **Allow Render to reach Atlas.** Render's free services don't have fixed IP addresses. In
      Atlas: **Security → Network Access → Add IP Address → Allow Access from Anywhere**
      (`0.0.0.0/0`). The database is then protected by its username and password only, so use a
      strong password. It's acceptable for a testnet demo; remove the entry after your viva if
      you like.

### Step 1: Render (backend and relayer)

1. Sign in at [render.com](https://render.com) with your GitHub account.
2. **New → Blueprint**, select your repository. Render reads `render.yaml` and shows two services,
   `uni-voting-backend` and `uni-voting-relayer`. Render asks for a payment card before it creates
   Blueprint services (and sometimes for single free services too), to check you're a real person.
   If you don't want to add one, use Option 1.
3. Fill in the values it asks for:

   | Service | Variable | Value |
   | --- | --- | --- |
   | backend | `MONGODB_URI` | your Atlas connection string |
   | backend | `MONGODB_DB` | your backend database name, e.g. `University-Election` |
   | backend | `RPC_URL` | your Alchemy Sepolia URL |
   | backend | `CORS_ORIGINS` | leave blank for now (step 3) |
   | backend | `RELAYER_URL` | leave blank for now (step 3) |
   | relayer | `RPC_URL` | your Alchemy Sepolia URL |
   | relayer | `RELAYER_PRIVATE_KEY` | the relayer wallet's private key |
   | relayer | `MONGODB_URI` | your Atlas connection string |
   | relayer | `CORS_ORIGINS` | leave blank for now (step 3) |

   `JWT_SECRET` and `RELAYER_MONITOR_TOKEN` are generated automatically. Everything else is
   already set in `render.yaml`.
4. Click **Apply**. The first build takes a few minutes. When both are *Live*, copy their URLs
   (shown at the top of each service).
5. Check them in a browser:
   - `https://<backend>.onrender.com/health` → `{"ok":true}`
   - `https://<relayer>.onrender.com/health` → `"acceptingVotes": true`

   If the relayer says `fundsLow`, send its wallet some Sepolia ETH.

### Step 2: Vercel (frontend)

1. Sign in at [vercel.com](https://vercel.com) with your GitHub account.
2. **Add New → Project**, import your repository.
3. Set **Root Directory** to `frontend` (click *Edit* next to it). Vercel then finds
   `frontend/vercel.json`, which has the install and build commands. Leave the framework preset
   as detected (Vite).
4. Under **Environment Variables**, add:

   | Name | Value |
   | --- | --- |
   | `VITE_BACKEND_URL` | `https://<backend>.onrender.com` |
   | `VITE_RELAYER_URL` | `https://<relayer>.onrender.com` |
   | `VITE_CHAIN_ID` | `11155111` |
   | `VITE_CHAIN_NAME` | `Sepolia` |
   | `VITE_EXPLORER_URL` | `https://sepolia.etherscan.io` |

5. Click **Deploy**. Copy the site's URL, e.g. `https://uni-voting.vercel.app`.

These values are built into the site. If you change one later, redeploy the frontend
(**Deployments → … → Redeploy**).

### Step 3: Connect them

Back in Render, open each service → **Environment**:

- **backend:**
  - `CORS_ORIGINS` = your Vercel URL, e.g. `https://uni-voting.vercel.app`
  - `RELAYER_URL` = your relayer URL
- **relayer:** `CORS_ORIGINS` = your Vercel URL

Save. Render restarts the services with the new values. To also use the hosted services from your
local frontend, separate origins with a comma: `https://uni-voting.vercel.app,http://localhost:5173`.

### Step 4: Test it

Open the Vercel URL on your phone (mobile data is fine):

- [ ] The home page shows the election.
- [ ] A demo student can sign in (`BCS-2022-001` … password `Student@2026`).
- [ ] The admin can sign in. On a desktop browser with MetaMask, connect the deployer account on
      Sepolia.
- [ ] Voting with a backup file works, and the vote appears on the Transactions page and on
      Sepolia Etherscan.

## Before a presentation (Option 2)

- **Wake the services up 5 minutes before.** Free Render services sleep after 15 minutes without
  traffic, and the first request then takes 30–60 seconds. Open both `/health` URLs and the site
  once.
- Check the relayer wallet still has Sepolia ETH (relayer `/health`).
- Keep the local setup ready on your laptop as a backup.

## Starting a fresh election on the hosted demo (Option 2)

The hosted services use the same Atlas database and the same `sepolia.json` as your local setup:

1. Locally, with your local backend and relayer stopped, run
   `npm run new-election -- --name "..."`. It deploys the new contract and clears the old election
   data in Atlas.
2. Commit and push the updated `contracts/deployments/sepolia.json`. Render redeploys both
   services automatically and they pick up the new contract.
3. Continue with the election set-up in [NEW-ELECTION.md](NEW-ELECTION.md).

## Notes (Option 2)

- **Updates:** every `git push` to `main` redeploys all three automatically.
- **Free-plan limits:** Render gives 750 free instance hours per month per account. Two services
  that sleep when idle stay well within that for a demo. Vercel's Hobby plan is for personal,
  non-commercial projects, which this is.
- **Security:**
  - The demo uses test ETH only.
  - The relayer refuses requests without a valid voter proof *before* spending gas, and
    rate-limits requests, so random traffic can't drain its wallet.
  - Never put real student data into this demo.
