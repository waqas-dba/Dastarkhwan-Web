/// <reference types="vite/client" />

/**
 * Every build-time variable the SPA reads (config/secrets lane E).
 * ALL of these are PUBLIC by definition: Vite bakes VITE_* values into
 * the browser bundle where anyone can read them. A secret must never
 * be given a VITE_* name or placed in a frontend .env file — secrets
 * live only on the backend (env / secret files) and public runtime
 * values that must change without a rebuild are served by the backend
 * (see src/lib/runtimeConfig.ts). Build identity (VITE_BUILD_SHA /
 * VITE_RELEASE_ID) is read by vite.config.ts from process.env and
 * stamped via the defines below; it is listed here so .env.example
 * and this declaration stay the complete catalogue.
 */
interface ImportMetaEnv {
  /** PUBLIC. API origin; empty/unset = same-origin (production). */
  readonly VITE_API_BASE_URL?: string;
  /** PUBLIC. Comma-separated platform hosts; runtime config overrides. */
  readonly VITE_PLATFORM_HOSTS?: string;
  /** PUBLIC. Map tile URL template; runtime config overrides. */
  readonly VITE_MAP_TILE_URL?: string;
  /** PUBLIC. Map tile attribution text/HTML; runtime config overrides. */
  readonly VITE_MAP_TILE_ATTRIBUTION?: string;
  /** PUBLIC. Geocoding endpoint; runtime config overrides. */
  readonly VITE_GEOCODING_URL?: string;
  /** PUBLIC build identity, stamped by vite.config.ts (not read in src). */
  readonly VITE_BUILD_SHA?: string;
  /** PUBLIC build identity, stamped by vite.config.ts (not read in src). */
  readonly VITE_RELEASE_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** MVP-01: frontend commit stamped at build time (vite.config define). */
declare const __BUILD_SHA__: string;

/** Frontend release id stamped at build time (vite.config define). */
declare const __RELEASE_ID__: string;
