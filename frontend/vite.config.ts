import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Unit tests only: test/e2e runs under node:test via `npm run e2e`.
  test: { include: ["src/**/*.test.ts"] },
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
  build: {
    target: "es2022",
    // The ZK prover (snarkjs) is large; it is split into its own chunk and only loaded on the vote page.
    chunkSizeWarningLimit: 2500
  }
});
