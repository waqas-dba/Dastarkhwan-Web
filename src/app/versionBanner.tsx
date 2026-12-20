import { useEffect, useRef, useState } from "react";
import { apiRequest } from "@/lib/api/client";

/**
 * Compatibility refresh banner (VER-04): a long-lived tab must not
 * silently keep talking to a newer release. On mount we remember the
 * running server build from the public /version stamp; when the tab
 * regains focus we ask again (throttled, focus-only — no polling
 * timer). If the release changed, a non-blocking banner offers a
 * refresh. Nothing is forced: work in progress is never interrupted,
 * and "Later" hides the banner for that release only.
 *
 * The baseline is the first STAMPED /version answer this page load,
 * NOT the frontend build sha: app and server are a pair with
 * different shas, so comparing across them would banner on every
 * load. An unstamped build reports commit "unknown": that is not a
 * baseline and must not lock the banner off for the life of the tab
 * (the first deploy that stamps a real commit would never banner) —
 * the first real stamp after "unknown" simply becomes the baseline,
 * and only a later different stamp banners. A failed check says
 * nothing (the server-down banner owns that story).
 */
export interface ServerVersion {
  service?: string;
  version?: string;
  commit?: string;
  builtAtUtc?: string | null;
}

export function releaseChanged(baseline: string | null, current: string | null): boolean {
  return (
    !!baseline
    && !!current
    && baseline !== "unknown"
    && current !== "unknown"
    && baseline !== current
  );
}

const MIN_CHECK_GAP_MS = 60_000;

export function VersionRefreshBanner() {
  const baselineRef = useRef<string | null>(null);
  const lastCheckRef = useRef(0);
  const [newCommit, setNewCommit] = useState<string | null>(null);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      const now = Date.now();
      if (now - lastCheckRef.current < MIN_CHECK_GAP_MS) return;
      lastCheckRef.current = now;
      void apiRequest<ServerVersion>("/version", { auth: "none" })
        .then((v) => {
          if (cancelled) return;
          const commit = v?.commit?.trim() || null;
          // "unknown" is no stamp at all: never a baseline, never a
          // new version. The first real stamp (re-)baselines.
          if (!commit || commit === "unknown") return;
          if (baselineRef.current === null) {
            baselineRef.current = commit;
            return;
          }
          if (releaseChanged(baselineRef.current, commit)) setNewCommit(commit);
        })
        .catch(() => {
          // Silent: a failed version check is not a user problem.
        });
    };
    check();
    const onFocus = () => check();
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!newCommit || dismissedFor === newCommit) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-brand px-4 py-2 text-center text-sm font-medium text-on-brand"
    >
      <span>A new version of Dastarkhwan is available. Refresh when you are ready.</span>
      <button
        type="button"
        className="min-h-touch rounded-control bg-surface px-3 font-semibold text-brand-deep"
        onClick={() => window.location.reload()}
      >
        Refresh now
      </button>
      <button
        type="button"
        className="min-h-touch rounded-control px-3 font-semibold underline"
        onClick={() => setDismissedFor(newCommit)}
      >
        Later
      </button>
    </div>
  );
}
