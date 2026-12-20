/**
 * MVP-01 build identity (frontend leg): the commit this bundle was built
 * from, stamped by vite.config (`__BUILD_SHA__`, from VITE_BUILD_SHA in
 * deploy-pair.sh or the checkout HEAD locally). "unknown" is the honest
 * answer for an unstamped build — never invented. Shown beside the
 * backend build stamp on the platform overview so support can name the
 * running pair from a screenshot.
 */
export const FRONTEND_BUILD_SHA: string =
  typeof __BUILD_SHA__ === "string" && __BUILD_SHA__ ? __BUILD_SHA__ : "unknown";

/**
 * Release id of this bundle (YYYY.MM.DD.N), stamped by vite.config
 * (`__RELEASE_ID__`, from VITE_RELEASE_ID in deploy-pair.sh). Sent as
 * X-App-Release on every API call so the server logs which client
 * release a request came from and can refuse writes from a too-old
 * tab when the operator configures a minimum release. An unstamped
 * bundle honestly reports "unknown" — never invented; reads are
 * never blocked on it, and the server gate is off by default.
 */
export const APP_RELEASE: string =
  typeof __RELEASE_ID__ === "string" && /^\d+(\.\d+){1,5}$/.test(__RELEASE_ID__)
    ? __RELEASE_ID__
    : "unknown";

/** Plain release line for the platform overview, e.g.
 * "Release: app e67931c · server 32d6ecb". Either side may be unknown. */
export function releaseLine(frontendSha: string, backendCommit?: string | null): string {
  return `Release: app ${frontendSha || "unknown"} · server ${backendCommit || "unknown"}`;
}
