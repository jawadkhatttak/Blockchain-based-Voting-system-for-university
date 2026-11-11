# Contributing

Thanks for your interest in improving University Anonymous E-Voting. Ideas for work are listed in
the [roadmap](docs/ROADMAP.md).

## Before you start

1. **Open an issue** describing what you want to change, and why, before starting large work.
2. Read the [architecture](docs/01-architecture.md) and the
   [privacy rules](#privacy-rules-please-read). Many design choices exist to protect voter
   anonymity, and a change that looks harmless can break it.

## Development setup

You need Node.js 22.22 or later and npm. Microsoft Edge or Google Chrome is needed for the browser
tests.

```bash
git clone <your fork>
cd <repo>
npm install
npm run test:contracts && npm run test:relayer && npm run test:backend && npm test -w @uni-voting/frontend
npm run e2e        # full local run: chain, backend, relayer, and the UI in a headless browser
```

See [docs/SETUP.md](docs/SETUP.md) to run the whole system locally by hand.

## Project conventions

- **TypeScript everywhere.** The backend and relayer run `.ts` directly on Node, so use only
  *erasable* syntax: no `enum`, no `namespace`, no constructor parameter properties.
  `npm run typecheck -w <package>` checks it.
- **Validate input with zod** at every HTTP boundary, and reject unknown fields (`.strict()`).
- **The contract is the source of truth.** The backend and relayer may pre-check, but every rule
  must also be enforced on-chain.
- **Tests come with changes.** A bug fix should include a test that fails without it.
  - Contracts: Hardhat + Mocha with real Semaphore proofs (`contracts/test`)
  - Relayer and backend: `node:test` with fakes for the chain (`*/test/unit`) and real MongoDB in
    memory
  - Frontend: Vitest for logic (`frontend/src/**/*.test.ts`), plus the browser test in
    `frontend/test/e2e`
- **Keep the UI plain and accessible.** Use the existing components in
  `frontend/src/components/ui.tsx` and the tokens in `styles.css`.

## Privacy rules (please read)

These protect the link between a student and their vote. Pull requests that break them won't be
merged.

1. **The voting path must never carry the student's session.** No token, cookie or student ID on
   requests to the relayer, or on the public election endpoints used by the vote page.
2. **The identity secret never leaves the browser.** Only the public commitment (registration) and
   the proof (voting) are sent.
3. **Don't log or store** IP addresses, request bodies, proofs, login times, or anything that pairs a
   student with a time or a commitment, beyond what's already documented.
4. **Keep the backend and relayer separate:** separate services and separate databases.
5. **Never commit secrets.** `.env` files are ignored; keep it that way. Use the Hardhat keystore
   for deployment keys.

## Pull requests

- Keep each pull request focused on one change.
- Describe what changed, why, and how you tested it.
- Make sure the unit tests, the typecheck and `npm run e2e` pass.
- Update the docs (`README.md`, `docs/`) when behaviour or setup changes.
