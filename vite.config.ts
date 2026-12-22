/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { visualizer } from "rollup-plugin-visualizer";
import path from "node:path";
import { execSync } from "node:child_process";

const CSP =
  "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://js.hcaptcha.com https://www.google.com https://www.gstatic.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https: wss:; frame-src https://challenges.cloudflare.com https://*.hcaptcha.com https://www.google.com; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com";

// MVP-01 build identity: the frontend commit stamped into the bundle so
// the platform overview can name the running pair (FE sha + BE sha).
// deploy-pair.sh passes VITE_BUILD_SHA; a local build falls back to the
// checkout's HEAD, then honestly to "unknown". Public fact, no secrets.
function buildSha(): string {
  const fromEnv = process.env.VITE_BUILD_SHA?.trim();
  if (fromEnv && /^[0-9a-f]{7,40}$/i.test(fromEnv)) return fromEnv.toLowerCase();
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim() || "unknown";
  } catch {
    return "unknown";
  }
}

// Release id (YYYY.MM.DD.N) stamped into the bundle as the
// X-App-Release build identity; deploy-pair.sh passes VITE_RELEASE_ID.
// Unstamped/invalid builds honestly carry "unknown".
function releaseId(): string {
  const fromEnv = process.env.VITE_RELEASE_ID?.trim();
  return fromEnv && /^\d+(\.\d+){1,5}$/.test(fromEnv) ? fromEnv : "unknown";
}

export default defineConfig(({ mode, command }) => ({
  define: {
    __BUILD_SHA__: JSON.stringify(buildSha()),
    __RELEASE_ID__: JSON.stringify(releaseId()),
  },
  plugins: [
    react(),
    // A-18: production document CSP (meta). Dev is exempt — Vite's HMR
    // preamble is inline. Hosting headers remain the stronger layer.
    ...(command === "build"
      ? [{
          name: "dk-csp-meta",
          transformIndexHtml: () => [
            { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" as const },
          ],
        }]
      : []),
    // WS-11 P1 CLS: preload the two Inter weights used above the fold
    // (400 body / 700 headings) so they are discovered from the HTML
    // instead of after the CSS bundle parses — the late font swap was
    // a measured 0.067–0.207 CLS source. Hashed asset names are read
    // from the emitted bundle; dev serves fonts through Vite directly.
    ...(command === "build"
      ? [{
          name: "dk-font-preload",
          transformIndexHtml: (_html: string, ctx: { bundle?: Record<string, unknown> }) =>
            Object.keys(ctx.bundle ?? {})
              .filter((name) => /inter-latin-(400|700)-normal-[^/]*\.woff2$/.test(name))
              .sort()
              .map((name) => ({
                tag: "link",
                attrs: {
                  rel: "preload",
                  as: "font",
                  type: "font/woff2",
                  href: `/${name}`,
                  crossorigin: "",
                },
                injectTo: "head" as const,
              })),
        }]
      : []),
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
          // Phone alerts: Firebase loads lazily (dynamic import in
          // pushClient) only when a person turns alerts on or a
          // registered phone opens the workspace — never on customer
          // first load. Named outside index/vendor so the bundle
          // budget counts it as the lazy chunk it is.
          "push-firebase": ["firebase/app", "firebase/messaging"],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Dev only: the backend API is root-level (no /api prefix). Same-origin in production.
      //
      // Target the backend's HTTPS dev port (5000) THROUGH this proxy, with
      // secure:false so Node accepts the ASP.NET dev certificate. The browser
      // only ever talks to http://localhost:5173, so there is no CORS, no
      // mixed content and the refresh cookie stays same-origin. Keep it
      // localhost: opened via a LAN IP (--host, e.g. 192.168.1.x:5173) the
      // origin is not trustworthy, the browser drops the Secure refresh
      // cookie over plain http, and remember-me / silent refresh silently
      // die. (Direct-to-API instead of this proxy needs HTTPS plus the
      // backend's Identity:CookieSession:CrossSite=true — see .env.example.)
      //
      // Why not the alternatives (both were live bugs):
      //  - plain http://localhost:5000 — 5000 is the HTTPS port; plain HTTP to
      //    it gets no HTTP response at all, so every API call failed at the
      //    network level ("Something went wrong. Please try again.").
      //  - http://localhost:5001 — the backend's HTTP port answers every
      //    request with a 307 redirect to https://localhost:5000 (HTTPS
      //    redirection middleware). The browser would follow it cross-origin
      //    to a self-signed dev cert and fail the same way.
      // Prefix parity (config/secrets lane E): every root-level API
      // prefix the SPA calls must be proxied here AND allowlisted in
      // the backend Caddyfile, or it works in dev and 404s as SPA
      // HTML in production (or vice versa). /notifications, /printing,
      // /feature-flags and /version were missing from one side or the
      // other; /domains and /runtime-config complete the set.
      ...Object.fromEntries(
        [
          "/identity",
          "/tenants",
          "/access",
          "/subscription",
          "/store",
          "/catalog",
          "/orders",
          "/delivery",
          "/payments",
          "/media",
          "/qr",
          "/notifications",
          "/printing",
          "/feature-flags",
          "/version",
          "/domains",
          "/runtime-config",
          "/health",
          // Caddy proxies /og-default.png to the API's embedded copy;
          // public/og-default.png is gitignored/generated, so without
          // this the dev og:image 404s (review P3-4).
          "/og-default.png",
        ].map((prefix) => [prefix, { target: "https://localhost:5000", secure: false }]),
      ),
      // Four API prefixes share their path with an SPA page route, so a
      // plain proxy would swallow the page itself: /s/{slug} (storefront
      // page vs public API — and a bare "/s" prefix would also swallow
      // Vite's own /src/* modules), /platform/* (portal pages vs platform
      // API) and /onboarding (wizard page vs onboarding API). For these,
      // proxy API calls but let browser navigations (Accept: text/html)
      // fall through to the SPA. The /s entry is additionally regex-scoped
      // to /s/<segment> so /src/* is never matched. /t/{token} is the
      // table-QR SPA page; Caddy proxies /t/* to the API share-preview
      // middleware, so dev mirrors that for non-navigation requests
      // (crawlers/preview fetches) while browsers get the SPA page.
      "^/t/[^/]": {
        target: "https://localhost:5000",
        secure: false,
        bypass: (req) =>
          req.headers.accept?.includes("text/html") ? "/index.html" : undefined,
      },
      "^/s/[^/]": {
        target: "https://localhost:5000",
        secure: false,
        bypass: (req) =>
          req.headers.accept?.includes("text/html") ? "/index.html" : undefined,
      },
      "/platform": {
        target: "https://localhost:5000",
        secure: false,
        bypass: (req) =>
          req.headers.accept?.includes("text/html") ? "/index.html" : undefined,
      },
      "/onboarding": {
        target: "https://localhost:5000",
        secure: false,
        bypass: (req) =>
          req.headers.accept?.includes("text/html") ? "/index.html" : undefined,
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
}));
