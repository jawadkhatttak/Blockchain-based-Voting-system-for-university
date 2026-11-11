// Same as seed-local.ts with SEED_MODE=setup (candidates only, election stays in Setup).
// A separate file so the npm script works the same on Windows and Unix shells.
process.env.SEED_MODE = "setup";
await import("./seed-local.ts");
