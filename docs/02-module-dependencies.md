# 2. Module dependencies

Arrows point from a module to what it depends on (`A --> B` means *A imports or uses B*).

## Packages in the repository

The repository is an npm workspaces monorepo with four packages. They don't import each other's
code: they share the deployed contract through `contracts/deployments/<network>.json`, and talk
over HTTP and JSON-RPC at runtime.

```mermaid
flowchart TB
    subgraph repo["Repository (npm workspaces)"]
        C["@uni-voting/contracts<br/>Solidity + Hardhat 3"]
        R["@uni-voting/relayer<br/>Express"]
        B["@uni-voting/backend<br/>Express"]
        F["@uni-voting/frontend<br/>React + Vite"]
        DEP[/"contracts/deployments/*.json<br/>contract address, deploy block, scope"/]
    end

    C -->|"deploy script writes"| DEP
    R -->|"reads at startup"| DEP
    B -->|"reads at startup"| DEP

    F -.->|"HTTP"| B
    F -.->|"HTTP"| R
    B -.->|"HTTP (monitoring)"| R

    subgraph ext["Main external libraries"]
        SEMC["@semaphore-protocol/contracts"]
        SEMJS["@semaphore-protocol/<br/>identity, group, proof"]
        ETH["ethers 6"]
        EXP["express 5, zod, helmet,<br/>express-rate-limit"]
        MDB["mongodb driver"]
        JOSE["jose (JWT)"]
        RR["react 19, react-router 8"]
        OZ["@openzeppelin/contracts"]
    end

    C --> SEMC
    C --> OZ
    R --> ETH
    R --> EXP
    R --> MDB
    B --> ETH
    B --> EXP
    B --> MDB
    B --> JOSE
    B -->|"group (root check)"| SEMJS
    F --> ETH
    F --> RR
    F -->|"identity, group, proof"| SEMJS
```

Solid arrows are build-time or file dependencies. Dotted arrows are runtime network calls.

## Smart contracts

```mermaid
flowchart LR
    AV["AnonymousVoting.sol"] --> IS["ISemaphore<br/>(interface)"]
    AV --> OWN["Ownable<br/>(OpenZeppelin)"]
    SI["SemaphoreImports.sol<br/>(local tests only)"] --> SEM["Semaphore.sol"]
    SI --> VER["SemaphoreVerifier.sol"]
    SI --> POS["PoseidonT3 library"]
    SEM --> VER
    SEM -->|"LeanIMT Merkle tree"| POS
    IS -.->|"implemented by"| SEM
```

On Sepolia, `AnonymousVoting` uses Semaphore's official deployment, so `SemaphoreImports.sol`
only exists to deploy a local copy for tests.

## How to read the service diagrams

Each service is drawn in **layers**. An arrow between two boxes means "a module in the upper box
uses modules in the lower box". Higher layers depend on lower ones, never the reverse. The table
under each diagram lists the exact imports.

## Relayer

```mermaid
flowchart TB
    subgraph L1["1. Entry point"]
        server["server.ts<br/>wiring, health checks,<br/>voting deadline"]
        config["config.ts<br/>env validation"]
    end
    subgraph L2["2. Request handling and background work"]
        app["app.ts<br/>HTTP routes"]
        submitter["submitter.ts<br/>delay, send queue,<br/>retries, tracking"]
    end
    subgraph L3["3. Adapters (swapped for fakes in tests)"]
        chain["chain.ts<br/>blockchain via ethers"]
        store["store/<br/>types.ts interface,<br/>memory.ts, mongo.ts"]
    end
    subgraph L4["4. Shared"]
        proof["proof.ts<br/>request schema"]
        errors["errors.ts<br/>error codes"]
        logger["logger.ts"]
    end

    server --> config
    server -->|"creates"| L2
    server -->|"creates"| L3
    L2 --> L3
    L2 --> L4
    L3 --> L4
```

| Module | Uses |
| --- | --- |
| `server.ts` | `config`, `app`, `submitter`, `chain`, `store/memory`, `store/mongo`, `logger` |
| `app.ts` | `chain`, `store/types`, `proof`, `errors`, `logger` |
| `submitter.ts` | `chain`, `store/types`, `proof`, `errors`, `logger` |
| `chain.ts` | `proof`, `errors` |
| `store/memory.ts`, `store/mongo.ts` | `store/types` |
| `store/types.ts` | `proof`, `errors` |

`chain.ts` and `store/types.ts` are interfaces with real and test implementations. That is why the
unit tests can run the whole relayer without a blockchain or a database.

## Backend

```mermaid
flowchart TB
    subgraph L1["1. Entry point"]
        server["server.ts<br/>connects DB, chain, startup checks"]
        config["config.ts<br/>env validation"]
    end
    subgraph L2["2. HTTP application"]
        app["app.ts<br/>middleware, error handling"]
        deps["deps.ts<br/>shared dependencies<br/>passed to every route"]
    end
    subgraph L3["3. Routes"]
        rauth["routes/auth.ts<br/>student + admin login"]
        rstudent["routes/student.ts<br/>profile, registration"]
        relection["routes/election.ts<br/>public data, voter group"]
        radmin["routes/admin.ts<br/>approvals, batches, sync,<br/>students, transactions"]
    end
    subgraph L4["4. Services and adapters"]
        tokens["auth/tokens.ts<br/>JWT, requireRole"]
        passwords["auth/passwords.ts<br/>scrypt"]
        uni["university/<br/>provider.ts interface,<br/>mock.ts demo"]
        chain["chain.ts<br/>read-only chain,<br/>voter-group sync"]
        db["db.ts<br/>collections, indexes,<br/>deployment guard"]
        monitor["relayerMonitor.ts"]
        validation["validation.ts<br/>commitment rules"]
    end
    subgraph L5["5. Shared"]
        http["http.ts<br/>HttpError, codes"]
        logger["logger.ts"]
    end

    server --> config
    server --> app
    server -->|"creates"| L4
    app --> deps
    app --> L3
    L3 --> L4
    L3 --> L5
    L4 --> L5
```

| Module | Uses |
| --- | --- |
| `server.ts` | `config`, `app`, `db`, `chain`, `university/mock`, `auth/tokens`, `relayerMonitor`, `logger` |
| `app.ts` | all four routes, `deps`, `http`, `logger` |
| `deps.ts` (types only) | `db`, `chain`, `auth/tokens`, `university/provider`, `relayerMonitor`, `logger` |
| `routes/auth.ts` | `auth/passwords`, `validation`, `http` |
| `routes/student.ts` | `auth/tokens`, `chain`, `db`, `validation`, `http`, `logger` |
| `routes/election.ts` | `db`, `http`, `logger` |
| `routes/admin.ts` | `auth/tokens`, `db`, `university/provider`, `validation`, `routes/election`, `http`, `logger` |
| `university/mock.ts` | `university/provider`, `auth/passwords` |
| `auth/tokens.ts` | `http` |
| `db.ts` | `chain` (the voter-group store type) |

`deps.ts` collects the database, university provider, chain reader, token service and relayer
monitor into one object that every route receives. Tests pass in a fake chain and a fake relayer
through the same object.

## Frontend

```mermaid
flowchart TB
    subgraph L1["1. App shell"]
        app["main.tsx, App.tsx<br/>routes"]
        layout["components/Layout.tsx<br/>components/RequireAuth.tsx"]
    end
    subgraph L2["2. Pages"]
        subgraph spages["Student and public: pages/"]
            p1["Home, StudentLogin,<br/>StudentDashboard, Results"]
            p2["Register<br/>identity wizard"]
            p3["Vote<br/>anonymous voting"]
        end
        subgraph apages["Admin: admin/"]
            a1["Overview, Registrations,<br/>Batches, Transactions,<br/>Students, ElectionSettings"]
        end
    end
    subgraph L3["3. State and UI building blocks"]
        auth["auth/AuthContext.tsx<br/>student + admin sessions"]
        adminctx["admin/AdminContext.tsx<br/>election data, MetaMask<br/>admin/WalletPanel.tsx"]
        ui["components/ui.tsx<br/>components/IdentityInput.tsx"]
        hooks["hooks/useAsync.ts<br/>hooks/useNow.ts"]
    end
    subgraph L4["4. Logic: lib/"]
        api["api.ts<br/>backend + relayer clients"]
        backup["identityBackup.ts"]
        vote["vote.ts<br/>group check, proof"]
        wallet["wallet.ts<br/>MetaMask, admin ABI"]
        countdown["countdown.ts"]
        types["types.ts, format.ts"]
    end

    app --> layout
    app --> L2
    app --> auth
    L2 --> L3
    L2 --> L4
    L3 --> L4
```

| Module | Uses (main ones) |
| --- | --- |
| `pages/Register.tsx` | `identityBackup`, `api`, `IdentityInput`, `AuthContext` |
| `pages/Vote.tsx` | `vote`, `identityBackup`, `countdown`, `api`, `IdentityInput`, `useNow` (no student session) |
| `pages/Home.tsx`, `pages/Results.tsx` | `api`, `countdown`, `useAsync`, `useNow` |
| `pages/StudentLogin.tsx`, `pages/StudentDashboard.tsx` | `api`, `AuthContext` |
| `admin/AdminContext.tsx` | `api`, `wallet`, `AuthContext`, `useAsync` |
| `admin/Overview.tsx` | `AdminContext`, `wallet`, `countdown`, `WalletPanel` |
| `admin/Batches.tsx` | `AdminContext`, `wallet`, `api`, `WalletPanel` |
| `admin/Transactions.tsx` | `AdminContext`, `api`, `vote` (error texts) |
| `admin/Registrations.tsx`, `admin/Students.tsx`, `admin/ElectionSettings.tsx` | `AdminContext`, `api` |
| `auth/AuthContext.tsx` | `api` |

`vote.ts` loads the prover (`@semaphore-protocol/proof`, which pulls in snarkjs) only when a vote
is cast. The rest of the app never downloads it.
