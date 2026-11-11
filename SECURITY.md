# Security

## Status

This is a final-year university project and a **prototype**. It runs on the Ethereum **Sepolia
testnet** with a **simulated** university login. It has not had a professional security audit.
Don't use it for binding elections without one.

## Reporting a vulnerability

If you find a security or privacy problem, especially one that could:

- link a student to their vote,
- let someone vote twice, vote without being eligible, or change a vote,
- leak a voter's identity secret, or
- let a non-admin manage the election,

please **don't open a public issue**. Use GitHub's
[private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
(the repository's *Security* tab → *Report a vulnerability*), or contact the maintainer privately.
Include steps to reproduce, if you can.

## Known limitations (by design)

These are documented trade-offs, not vulnerabilities:

- **Choices are public on-chain.** Only the voter is anonymous. Ballots aren't encrypted, and there
  is no coercion resistance or receipt-freeness.
- **Network metadata isn't hidden.** IP addresses and timing can still link requests. The relayer's
  random delay only reduces this.
- **No identity recovery.** A lost backup means the student can't vote. A stolen backup lets
  someone else vote in their place.
- **The admin is a single key.** The contract owner controls candidates, the voter list and early
  closing, but can't forge, change or remove votes.
- **The relayer is trusted for availability.** It could refuse to submit votes, though it can't
  change them, and anyone can call `castVote` directly.
- **The backend links students to commitments** for registration. That link must never be joined
  with relayer data.

See [docs/01-architecture.md](docs/01-architecture.md) for what each component knows.
