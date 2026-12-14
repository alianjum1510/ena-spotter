import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    allowedHosts: ["frontend"], // reachable by service name inside docker compose
    // File events don't cross Docker bind mounts on macOS; poll so edits hot-reload.
    watch: process.env.VITE_POLL ? { usePolling: true, interval: 300 } : undefined,
    // Under docker compose the API is the `backend` service.
    proxy: { "/api": process.env.API_PROXY_TARGET ?? "http://127.0.0.1:8000" },
  },
  build: { chunkSizeWarningLimit: 1200 },
});
