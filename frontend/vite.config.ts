import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Unit tests only: test/e2e runs under node:test via `npm run e2e`.
  test: { include: ["src/**/*.test.ts"] },
  server: { port: 5173, strictPort: true },
  preview: {
    port: 5173,
    strictPort: true,
    // Public demo (npm run demo:public): the site is reached through a Cloudflare quick tunnel, and
    // the backend and relayer are forwarded under /api and /relayer so one address serves everything.
    allowedHosts: [".trycloudflare.com"],
    proxy: {
      "/api": { target: "http://127.0.0.1:4000", rewrite: (p) => p.replace(/^\/api/, ""), xfwd: true },
      "/relayer": { target: "http://127.0.0.1:4001", rewrite: (p) => p.replace(/^\/relayer/, ""), xfwd: true }
    }
  },
  build: {
    target: "es2022",
    // The ZK prover (snarkjs) is large; it is split into its own chunk and only loaded on the vote page.
    chunkSizeWarningLimit: 2500
  }
});
