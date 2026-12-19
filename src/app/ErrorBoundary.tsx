import { Component, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { reportClientError } from "@/lib/errorReporting";

/**
 * Error boundaries (OPS-03, 2026-12-19): a render crash used to
 * white-screen the whole app with no way out but a manual reload.
 * Root boundary (main.tsx) is the last resort; RouteErrorBoundary
 * wraps every route element in router.tsx so one page crashing
 * leaves the shell and navigation alive, and navigating away clears
 * the failure. The fallback renders ONLY on a crash — normal pages,
 * including the locked storefront layout, are untouched.
 *
 * Copy tells the truth about which failure happened: a failed lazy
 * chunk after a deploy says "new version, reload"; a render crash
 * says the page itself hit a problem. Neither blames the server or
 * the connection — server-down has its own banner/state and must
 * not be misattributed to a crash (or the reverse).
 */
const CHUNK_LOAD_RE =
  /loading chunk|dynamically imported module|importing a module script failed|unable to preload css/i;

export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_LOAD_RE.test(error.message);
}

/** Shared plain-words crash state (boundary + router error page).
 *  onRetry is offered only for render crashes: a failed lazy chunk
 *  caches its rejection, so re-rendering cannot recover it — reload
 *  is the only honest action there. */
export function CrashFallback({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry?: () => void;
}) {
  const chunk = isChunkLoadError(error);
  return (
    <div className="mx-auto max-w-md px-4 py-8 text-center" role="alert">
      <h1 className="mb-1.5 text-lg font-semibold">
        {chunk ? "Something went wrong" : "This page hit a problem"}
      </h1>
      <p className="mb-4 text-muted">
        {chunk
          ? "A new version of Dastarkhwan may have just been released. Reloading the page usually fixes this."
          : "Something on this page stopped working. The problem is on this page, not your internet connection. Try again, or reload the page."}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {!chunk && onRetry ? (
          <button
            type="button"
            className="min-h-touch rounded-control bg-brand px-4 font-semibold text-on-brand"
            onClick={onRetry}
          >
            Try again
          </button>
        ) : null}
        <button
          type="button"
          className={
            !chunk && onRetry
              ? "min-h-touch rounded-control border border-line bg-surface px-4 font-semibold text-ink"
              : "min-h-touch rounded-control bg-brand px-4 font-semibold text-on-brand"
          }
          onClick={() => window.location.reload()}
        >
          Reload the page
        </button>
      </div>
    </div>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
  /** When this changes (route navigation), a caught failure clears
   *  so the next page is not stuck behind the last page's crash. */
  resetKey?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    reportClientError("render", error);
  }

  componentDidUpdate(prev: ErrorBoundaryProps): void {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <CrashFallback error={error} onRetry={() => this.setState({ error: null })} />
    );
  }
}

/** Route-level boundary: keyed to the pathname so navigating to
 *  another page always escapes a crashed one. */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
}
