/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";
import path from "node:path";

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
      "/identity": "http://localhost:5000",
      "/tenants": "http://localhost:5000",
      "/access": "http://localhost:5000",
      "/subscription": "http://localhost:5000",
      "/store": "http://localhost:5000",
      "/catalog": "http://localhost:5000",
      "/orders": "http://localhost:5000",
      "/onboarding": "http://localhost:5000",
      "/s": "http://localhost:5000",
      "/qr": "http://localhost:5000",
      "/platform": "http://localhost:5000",
      "/health": "http://localhost:5000",
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
}));
