/** Which kind of host the SPA is being served on. Pure and dependency
 *  free so auth surfaces can gate platform-only features (Google
 *  sign-in) without importing the shell/custom-domain boot code. */

const DEV_PLATFORM_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export type HostKind = "platform" | "custom-strict" | "custom-tolerant";

export function hostKind(hostname: string, platformHosts: string[]): HostKind {
  const host = hostname.trim().toLowerCase();
  if (DEV_PLATFORM_HOSTS.has(host) || platformHosts.includes(host)) return "platform";
  return platformHosts.length > 0 ? "custom-strict" : "custom-tolerant";
}
