import { env } from "./env";

/** Backend-served PUBLIC runtime config snapshot. Parser/loader live in
 *  runtimeConfigLoad.ts (lazy chunk, entry-bundle budget); this module
 *  only holds the last loaded value. Nothing secret may ever be added:
 *  the payload is served to anonymous browsers. */
export interface RuntimeConfig {
  platformHosts: string[];
  mapTileUrl: string;
  mapTileAttribution: string;
  geocodingUrl: string;
  /** Google sign-in (public facts only): the server says whether it is
   *  on and names the PUBLIC OAuth client ID. The client secret never
   *  leaves the backend and must never be added here. Both default
   *  off/empty, so an unconfigured backend renders no Google button. */
  googleEnabled: boolean;
  googleClientId: string;
}
export const EMPTY_RUNTIME_CONFIG: RuntimeConfig = {
  platformHosts: [],
  mapTileUrl: "",
  mapTileAttribution: "",
  geocodingUrl: "",
  googleEnabled: false,
  googleClientId: "",
};
let snapshot: RuntimeConfig = EMPTY_RUNTIME_CONFIG;
export function runtimeConfigSnapshot(): RuntimeConfig {
  return snapshot;
}
export function setRuntimeConfigSnapshot(config: RuntimeConfig): void {
  snapshot = config;
}
/** Backend hosts merged over build-time hosts (either source naming
 *  the host is enough; a backend omission cannot turn the platform
 *  host into an unknown custom domain). */
export function effectivePlatformHosts(runtime: RuntimeConfig = snapshot): string[] {
  return [...new Set([...env.platformHosts, ...runtime.platformHosts])];
}
export function resetRuntimeConfigForTests(): void {
  snapshot = EMPTY_RUNTIME_CONFIG;
}
