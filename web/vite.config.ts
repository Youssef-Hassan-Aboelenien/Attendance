import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // In development the API runs on `wrangler dev` (port 8787); in production the Worker serves both on one origin.
  server: { proxy: { "/api": { target: process.env.VITE_DEV_API ?? "http://localhost:8787", changeOrigin: false } } },
  test: { environment: "jsdom", include: ["test/**/*.test.{ts,tsx}"], globals: false },
});
