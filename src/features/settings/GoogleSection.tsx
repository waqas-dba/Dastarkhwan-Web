import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorState, Field, SectionCard, SuccessNote } from "@/components/shared";
import { ApiProblem } from "@/lib/api/problem";
import {
  clearClientSessionData,
  endTenantSession,
} from "@/lib/auth/session";
import { PasswordInput } from "@/features/auth/components";
import { GoogleMark, useGoogleRuntimeConfig } from "@/features/auth/googleButton";
import {
  beginGoogleLink,
  disconnectGoogle,
  fetchGoogleStatus,
  googleOutcomeMessage,
  isGoogleVisibleForConfig,
  safeGoogleStartPath,
} from "@/features/auth/googleApi";

/**
 * Account-settings Google row: connected state, Connect, Disconnect.
 * Connect shows only where Google can work (platform host + server
 * config enabled with a client ID) — never a dead control.
 * Disconnect shows whenever the account is linked, even when Google
 * sign-in is turned off (flag killed / config removed) and even off
 * the platform host (shop domain / platform hosts misconfigured):
 * removing a credential must stay possible, and the backend unlink
 * is deliberately not flag/config/host gated (C-1). Connect, by
 * contrast, shows only on a platform host where Google can work.
 * Linking and unlinking both re-enter the existing password (never
 * auto-link on email match), and disconnect is refused with plain
 * guard copy when Google is the account's only way to sign in.
 */
export function GoogleSection({
  onNavigate,
  hostnameOverride,
  embedded = false,
}: {
  /** Test seam for the full-page Google redirect. */
  onNavigate?: (url: string) => void;
  /** Test seam for the serving host (shop domain vs platform host). */
  hostnameOverride?: string;
  /** Render as a row inside the Sign-in & safety card (My account
   *  balanced grid) instead of its own card. */
  embedded?: boolean;
} = {}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const config = useGoogleRuntimeConfig();
  const [searchParams] = useSearchParams();
  // Capture the link-result note once, then scrub it from the address
  // bar so a refresh does not replay a stale "connected" message.
  const [outcome] = useState(() => searchParams.get("google"));
  const [dialog, setDialog] = useState<"connect" | "disconnect" | null>(null);
  const [password, setPassword] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const hostname = hostnameOverride ?? window.location.hostname;
  const visible = isGoogleVisibleForConfig(hostname, config);
  const status = useQuery({
    queryKey: ["identity", "google-status"],
    queryFn: fetchGoogleStatus,
    retry: false,
    // Asked on every host, Google on or off (C-1): only the server
    // knows whether this account is linked, and a linked account
    // must always reach Disconnect — including on a shop domain.
    // Connect stays gated by `visible` below.
  });

  // Not connectable here and not linked: no row. (Off-host this also
  // covers status pending/error: no flash, no fake row; a linked
  // account's Disconnect row appears once status answers.)
  if (!visible && !status.data?.connected) return null;
  // Server says disabled and not linked: no row either.
  if (status.data && !status.data.enabled && !status.data.connected) return null;

  // Callback truth: link failure/cancel return here; a successful
  // link revokes sessions and lands on /login?google=linked instead.
  const outcomeMessage =
    outcome === "link-failed" || outcome === "link-cancelled"
      ? googleOutcomeMessage(outcome)
      : null;
  const scrubOutcome = () => {
    if (window.location.search.includes("google=")) {
      const url = new URL(window.location.href);
      url.searchParams.delete("google");
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  };

  const openDialog = (kind: "connect" | "disconnect") => {
    setPassword("");
    setDialogError(null);
    setNote(null);
    setDialog(kind);
  };

  // Exact backend error codes (auth.google_* / auth.wrong_current_password),
  // mapped to plain words — never raw codes, never substring guessing.
  const passwordRefused = (e: unknown): string => {
    if (e instanceof ApiProblem && e.code === "auth.wrong_current_password")
      return "That password was not accepted. Check it and try again — nothing has changed.";
    if (e instanceof ApiProblem && e.code === "auth.password_not_set")
      return "Set a password first, then connect Google.";
    if (e instanceof ApiProblem && e.code === "auth.google_already_linked")
      return "Google is already connected to this account.";
    if (e instanceof ApiProblem && e.code === "auth.google_not_available")
      return "Google sign-in is not available right now. Nothing has changed.";
    if (e instanceof ApiProblem && e.isRateLimited)
      return "Too many tries. Please wait a few minutes and try again — nothing has changed.";
    return "That did not work just now. Please try again in a moment — nothing has changed.";
  };

  const doConnect = async () => {
    setBusy(true);
    setDialogError(null);
    try {
      const res = await beginGoogleLink(password);
      const startPath = safeGoogleStartPath(res.startUrl);
      if (startPath) {
        if (onNavigate) onNavigate(startPath);
        else window.location.assign(startPath);
        return;
      }
      setDialogError("Google could not be connected just now. Please try again.");
      setBusy(false);
    } catch (e) {
      if (e instanceof ApiProblem && e.code === "auth.google_already_linked") {
        await queryClient.invalidateQueries({ queryKey: ["identity", "google-status"] });
      }
      setDialogError(passwordRefused(e));
      setBusy(false);
    }
  };

  const doDisconnect = async () => {
    setBusy(true);
    setDialogError(null);
    try {
      const res = await disconnectGoogle(password);
      if (res.sessionsRevoked) {
        // The server revoked every session, this device included:
        // clear locally and sign in again with email + password.
        // Navigate first: ending the session first lets the tenant
        // guard's "session ended" redirect win the race and clobber
        // the disconnected note.
        navigate("/login?google=disconnected", { replace: true });
        endTenantSession();
        clearClientSessionData();
        queryClient.clear();
        return;
      }
      setDialog(null);
      setNote("Google is disconnected. Sign in with your email and password.");
      await queryClient.invalidateQueries({ queryKey: ["identity", "google-status"] });
      setBusy(false);
    } catch (e) {
      if (e instanceof ApiProblem && e.code === "auth.google_last_credential") {
        setDialogError(
          "Google is your only way to sign in right now. Set a password first, then disconnect Google.",
        );
      } else if (e instanceof ApiProblem && e.code === "auth.google_not_linked") {
        setDialog(null);
        setNote("Google is not connected to this account.");
        await queryClient.invalidateQueries({ queryKey: ["identity", "google-status"] });
      } else {
        setDialogError(passwordRefused(e));
      }
      setBusy(false);
    }
  };

  const data = status.data;
  const onlyCredential = Boolean(data?.connected && !data.hasPassword);
  const noPasswordToProve = Boolean(data && !data.connected && !data.hasPassword);

  const inner = (
    <>
      <h2 className={embedded
        ? "mb-1 flex min-h-[52px] items-center gap-2.5 text-base font-semibold"
        : "mb-3 flex items-center gap-2 text-base font-semibold"}>
        {embedded ? (
          <span className="grid h-9 w-9 flex-none place-items-center rounded-control bg-brand-soft" aria-hidden>
            <GoogleMark className="h-5 w-5" />
          </span>
        ) : (
          <GoogleMark className="h-5 w-5" />
        )}
        Google sign-in
      </h2>
      {outcomeMessage ? (
        <div className="mb-3">
          {outcomeMessage.tone === "success" ? (
            <SuccessNote>{outcomeMessage.text}</SuccessNote>
          ) : (
            <p role="status" className="text-sm font-medium text-ink">
              {outcomeMessage.text}
            </p>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="mt-1 min-h-touch"
            onClick={scrubOutcome}
          >
            Dismiss
          </Button>
        </div>
      ) : null}
      {note ? (
        <div className="mb-3">
          <SuccessNote>{note}</SuccessNote>
        </div>
      ) : null}
      {status.isPending ? (
        <p role="status" className="text-sm text-muted">
          Checking Google sign-in…
        </p>
      ) : status.isError || !data ? (
        <ErrorState
          message="Google sign-in status could not be loaded."
          onRetry={() => void status.refetch()}
        />
      ) : data.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-base">
            <span className="font-medium">Google connected</span>
            {data.email ? (
              <>
                {" "}
                <span className="text-muted">
                  (<bdi>{data.email}</bdi>)
                </span>
              </>
            ) : null}
            <span className="block text-sm text-muted">
              {data.enabled
                ? "You can sign in with Google on the Dastarkhwan sign-in page."
                : "Google sign-in is turned off right now. You can disconnect Google here."}
            </span>
            {onlyCredential ? (
              <span className="mt-1 block text-sm font-medium text-ink">
                Google is your only way to sign in right now. Set a password first, then you
                can disconnect Google.{" "}
                <Link className="font-semibold text-brand underline" to="/forgot-password">
                  Set a password
                </Link>
              </span>
            ) : null}
          </p>
          <Button
            variant="outline"
            className="min-h-touch max-sm:w-full"
            disabled={onlyCredential}
            onClick={() => openDialog("disconnect")}
          >
            Disconnect Google
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-base">
            <span className="font-medium">Google not connected</span>
            <span className="block text-sm text-muted">
              Connect Google to sign in without your password on this account.
            </span>
            {noPasswordToProve ? (
              <span className="mt-1 block text-sm font-medium text-ink">
                Set a password first, then connect Google.{" "}
                <Link className="font-semibold text-brand underline" to="/forgot-password">
                  Set a password
                </Link>
              </span>
            ) : null}
          </p>
          <Button
            variant="outline"
            className="min-h-touch max-sm:w-full"
            disabled={noPasswordToProve}
            onClick={() => openDialog("connect")}
          >
            Connect Google
          </Button>
        </div>
      )}

      <Dialog
        open={dialog !== null}
        onClose={() => {
          if (!busy) setDialog(null);
        }}
        title={dialog === "disconnect" ? "Disconnect Google?" : "Connect Google"}
        size="sm"
        footer={
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="min-h-touch flex-1 lg:min-h-control"
              disabled={busy}
              onClick={() => setDialog(null)}
            >
              Cancel
            </Button>
            <Button
              className="min-h-touch flex-1 lg:min-h-control"
              disabled={busy || !password}
              onClick={() => void (dialog === "disconnect" ? doDisconnect() : doConnect())}
            >
              {busy
                ? "Please wait…"
                : dialog === "disconnect"
                  ? "Disconnect Google"
                  : "Continue to Google"}
            </Button>
          </div>
        }
      >
        <p className="mb-3 text-base text-ink">
          {dialog === "disconnect"
            ? "You will sign in with your email and password after this. For your safety, disconnecting may sign you out everywhere."
            : "Write your password to prove this account is yours. Then Google will ask you to choose your Google account."}
        </p>
        <Field
          label="Your password"
          htmlFor="googlePassword"
          error={dialogError ?? undefined}
        >
          <PasswordInput
            label="Your password"
            id="googlePassword"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      </Dialog>
    </>
  );
  return embedded ? (
    <div aria-label="Google sign-in" className="border-t border-line/70 py-2">{inner}</div>
  ) : (
    <SectionCard ariaLabel="Google sign-in" className="mb-6">{inner}</SectionCard>
  );
}
