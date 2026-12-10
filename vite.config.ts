/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";
import path from "node:path";

// Dev proxy target: the API's plain-HTTP listener (see server.proxy below).
const apiTarget = process.env.DEV_API_PROXY_TARGET ?? "http://localhost:5001";

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    ...(mode === "analyze"
      ? [visualizer({ filename: "dist/stats.html", gzipSize: true })]
      : []),
  ],
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  build: {
    target: "es2020",
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-query": ["@tanstack/react-query"],
          "vendor-forms": ["react-hook-form", "zod", "@hookform/resolvers/zod"],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Dev only: the backend API is root-level (no /api prefix). Same-origin in production.
      // Target the API's HTTP listener: launchSettings has HTTPS on 5000 and
      // HTTP on 5001. Proxying plain HTTP to the HTTPS port fails instantly
      // ("socket hang up" -> the app's generic "Something went wrong.").
      // Override with DEV_API_PROXY_TARGET if your API listens elsewhere.
      "/identity": apiTarget,
      "/tenants": apiTarget,
      "/access": apiTarget,
      "/subscription": apiTarget,
      "/store": apiTarget,
      "/catalog": apiTarget,
      "/orders": apiTarget,
      "/onboarding": apiTarget,
      // "/s/" with a trailing slash (not "/s") so Vite's own /src/* module
      // requests are served by the dev server instead of being proxied.
      "/s/": apiTarget,
      "/qr": apiTarget,
      "/platform": apiTarget,
      "/health": apiTarget,
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
}));
