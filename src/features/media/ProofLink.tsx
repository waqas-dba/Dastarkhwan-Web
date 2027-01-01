import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { apiDownload, type AuthKind } from "@/lib/api/client";

/**
 * Private-file opener (payment proofs and legacy private files in
 * the cleanup library, so an old file can be identified before it
 * is renamed/deleted). Private media GET requires auth (owning
 * tenant with subscription permission, or platform reviewer) and
 * answers the identical 404 to everyone else — a bare <a href> or
 * <img src> to the proof URL carries no bearer token and can only
 * fail. So the file is fetched with auth as a blob and opened from an
 * object URL. The tab is pre-opened inside the tap so popup blockers
 * cannot eat it; if the fetch fails the tab is closed and a plain
 * reason is shown where the link was.
 */

/** Our own media path from a stored proof URL (relative or absolute
 *  same-host), or null for an external URL (legacy proofs hosted
 *  elsewhere are not served by our media endpoint). */
export function proofMediaPath(proofUrl: string): string | null {
  if (proofUrl.startsWith("/media/files/")) return proofUrl;
  try {
    const u = new URL(proofUrl);
    if (u.pathname.startsWith("/media/files/")) return u.pathname;
  } catch {
    /* not a URL */
  }
  return null;
}

/** Plain failure words, permission-true: a 403 says permission
 *  plainly; anything else (incl. the identical 404 private media
 *  answers everyone else) does not invent a reason. */
export function proofOpenFailureMessage(status?: unknown): string {
  return status === 403
    ? "You do not have permission to open this file."
    : "This file could not be opened just now. It may no longer be there — refresh and try again.";
}

export function ProofLink({
  proofUrl,
  auth,
  label = "Open proof",
  className,
}: {
  proofUrl: string;
  auth: AuthKind;
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const open = async () => {
    const path = proofMediaPath(proofUrl);
    if (!path) {
      window.open(proofUrl, "_blank", "noreferrer");
      return;
    }
    const tab = window.open("", "_blank");
    setBusy(true);
    setFailed(null);
    try {
      const blob = await apiDownload(path, auth);
      const url = URL.createObjectURL(blob);
      if (tab) {
        tab.location.href = url;
      } else {
        const a = document.createElement("a");
        a.href = url;
        a.target = "_blank";
        a.rel = "noreferrer";
        a.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      tab?.close();
      setFailed(proofOpenFailureMessage((e as { status?: unknown })?.status));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => void open()}
        className={className ?? "inline-flex min-h-touch items-center gap-1 font-medium text-brand underline"}
      >
        {busy ? "Opening…" : label} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
      </button>
      {failed ? (
        <span role="alert" className="text-sm font-medium text-danger">
          {failed}
        </span>
      ) : null}
    </span>
  );
}
