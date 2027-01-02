import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleHelp, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/misc";

/**
 * Server status, honest (approved prototype 2027-01-02): the only
 * live signal is the real readiness probe GET /health/ready (all
 * database contexts). Answer ok = Working, 503 = Problem, no answer
 * = Unknown — unknown is never shown as healthy/green. No uptime %,
 * no invented history: those need outside monitoring (not built).
 */
export type ServerState = "checking" | "working" | "problem" | "unknown";

export async function probeReady(): Promise<ServerState> {
  try {
    const res = await fetch("/health/ready", { headers: { accept: "application/json" } });
    if (res.ok) return "working";
    if (res.status === 503) return "problem";
    return "unknown";
  } catch {
    return "unknown";
  }
}

export function useServerState() {
  return useQuery({
    queryKey: ["server", "ready"],
    queryFn: probeReady,
    refetchInterval: 60_000,
    retry: false,
  });
}

export function ServerBanner({ state, checkedAt }: { state: ServerState; checkedAt?: number }) {
  const view = {
    checking: {
      cls: "border-line bg-surface text-ink",
      icon: <CircleHelp className="h-6 w-6 text-muted" aria-hidden />,
      big: "Checking…",
      meta: "Asking the server now. No answer yet is not the same as healthy.",
    },
    working: {
      cls: "border-success/40 bg-success-soft text-ink",
      icon: <CircleCheck className="h-6 w-6 text-success" aria-hidden />,
      big: "Everything is running",
      meta: "The server answered its readiness check — databases included.",
    },
    problem: {
      cls: "border-danger/40 bg-danger-soft text-ink",
      icon: <TriangleAlert className="h-6 w-6 text-danger" aria-hidden />,
      big: "Problem: a part of the server is not answering",
      meta: "Shops may not be able to save new orders right now.",
    },
    unknown: {
      cls: "border-warning/50 bg-warning-soft text-ink",
      icon: <CircleHelp className="h-6 w-6 text-warning" aria-hidden />,
      big: "We do not know — no news from server",
      meta: "Unknown is never shown as healthy. No news can mean the server stopped.",
    },
  }[state];
  return (
    <div className={`flex items-center gap-3 rounded-card border p-4 ${view.cls}`} role="status">
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface">{view.icon}</span>
      <div className="min-w-0">
        <p className="text-lg font-bold leading-tight">{view.big}</p>
        <p className="text-sm text-muted">
          {view.meta}
          {checkedAt ? ` Checked ${new Date(checkedAt).toLocaleTimeString()}.` : ""}
        </p>
      </div>
    </div>
  );
}

export function stateBadge(state: ServerState) {
  return state === "working" ? (
    <Badge tone="success">Working</Badge>
  ) : state === "problem" ? (
    <Badge tone="danger">Problem</Badge>
  ) : state === "checking" ? (
    <Badge tone="neutral">Checking</Badge>
  ) : (
    <Badge tone="warning">Unknown</Badge>
  );
}

/** Public status page: only what shops/customers need. No version,
 *  build, disk, database or error detail — that helps attackers. */
export default function PublicStatusPage() {
  const probe = useServerState();
  const state: ServerState = probe.isLoading ? "checking" : (probe.data ?? "unknown");
  const rows: [string, string][] = [
    ["Customer ordering", "Menus and placing orders"],
    ["Shop management", "Owners and staff sign-in"],
    ["Table QR menus", "Scan at table and order"],
  ];
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10">
      <p className="text-xl font-extrabold text-brand">Dastarkhwan</p>
      <h1 className="mt-1 text-2xl font-bold">Service status</h1>
      <p className="mb-4 text-sm text-muted">Checked every minute from the live server.</p>
      <ServerBanner state={state} checkedAt={probe.dataUpdatedAt || undefined} />
      <section aria-label="Services" className="mt-4 rounded-card border border-line bg-surface p-4">
        <h2 className="text-base font-bold">Services</h2>
        <p className="text-sm text-muted">Only what shops and customers need to know.</p>
        <ul className="mt-2 divide-y divide-line">
          {rows.map(([name, desc]) => (
            <li key={name} className="flex items-center gap-3 py-3">
              <span className="min-w-0 flex-1">
                <b className="block text-sm">{name}</b>
                <span className="text-xs text-muted">{desc}</span>
              </span>
              {stateBadge(state)}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted">
          History is not shown yet — we only show what we can check right now, never a
          made-up uptime number.
        </p>
      </section>
      <p className="mt-4 text-center text-sm text-muted">
        No server details are shown here on purpose.
        <br />
        Questions? Contact Dastarkhwan support.
      </p>
    </main>
  );
}
