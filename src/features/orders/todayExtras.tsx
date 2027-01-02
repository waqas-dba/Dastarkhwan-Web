import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronRight,
  History,
  MapPin,
  OctagonX,
  Search,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ErrorState, problemMessage } from "@/components/shared";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { catalogApi, type MenuActivityItem } from "@/features/catalog/api";
import { ordersApi } from "./api";
import { dineInTableLabel, orderTypeLabel } from "./model";

/**
 * Today extras (owner approved prototypes 2027-01-02, trimmed
 * dashboard review same day): Find order header search, Urgent
 * strip (max 3, absent when quiet), Changes today inside Menu
 * (only Check rows inline; routine changes live in View all),
 * Branches today (summary + attention branches only, searchable
 * View all), Team today (summary only — no attendance is recorded,
 * so none is shown or faked), Mark sold out sheet (Today only /
 * Until I turn it on).
 */

export function FindOrderButton({ branchId }: { branchId?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const needle = q.trim();
  const results = useQuery({
    queryKey: ["orders", "find", needle, branchId ?? "all"],
    queryFn: () => ordersApi.list({ search: needle, branchId, page: 1 }),
    enabled: open && needle.length >= 2,
    retry: false,
  });
  return (
    <>
      <Button variant="outline" className="min-h-touch lg:min-h-[42px]" onClick={() => setOpen(true)}>
        <Search className="h-[18px] w-[18px] text-brand" aria-hidden /> Find order
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Find order"
        mobileSheet
        footer={
          <Button variant="outline" size="lg" className="min-h-touch w-full" onClick={() => setOpen(false)}>
            Close
          </Button>
        }
      >
        <p className="text-sm text-muted">
          Type order number, mobile or name. Tap to open that exact order.
        </p>
        <div className="relative mt-2">
          <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand" aria-hidden />
          <Input
            aria-label="Find order by number, mobile or name"
            placeholder="Order number, mobile or name…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="min-h-touch ps-10"
            autoFocus
          />
        </div>
        {needle.length < 2 ? (
          <p className="mt-3 text-sm text-muted">Type at least 2 letters or numbers.</p>
        ) : results.isLoading ? (
          <p className="mt-3 text-sm text-muted" role="status">Searching…</p>
        ) : results.isError ? (
          <p className="mt-3 text-sm" role="alert">
            Search could not be done.{" "}
            <button type="button" className="font-semibold text-brand underline" onClick={() => void results.refetch()}>
              Try again
            </button>
          </p>
        ) : (results.data?.items ?? []).length === 0 ? (
          <p className="mt-3 text-sm text-muted">No order matches “{needle}”.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {(results.data?.items ?? []).slice(0, 8).map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  className="flex min-h-touch w-full flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-start text-sm"
                  onClick={() => {
                    setOpen(false);
                    navigate(`/app/orders/${o.id}`);
                  }}
                >
                  <strong>#<bdi>{o.orderNumber}</bdi></strong>
                  <span className="text-muted">
                    {dineInTableLabel(o) ?? orderTypeLabel(o.orderType)} · {o.customerName}
                  </span>
                  <span className="ms-auto font-semibold">{money(o.total, o.currency)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </>
  );
}

export interface UrgentItem {
  id: string;
  text: string;
  actionLabel: string;
  to?: string;
  onAction?: () => void;
}

/** Urgent strip: max 3, only when something is wrong/waiting. */
export function UrgentStrip({ items }: { items: UrgentItem[] }) {
  const shown = items.slice(0, 3);
  if (shown.length === 0) return null;
  return (
    <section aria-label="Needs attention" className="mb-3 space-y-1.5">
      {shown.map((item) => {
        const inner = (
          <>
            <AlertTriangle className="h-[18px] w-[18px] shrink-0 text-warning" aria-hidden />
            <span className="min-w-0 flex-1">{item.text}</span>
            <span className="inline-flex shrink-0 items-center gap-0.5 font-bold text-brand">
              {item.actionLabel} <ChevronRight className="h-4 w-4" aria-hidden />
            </span>
          </>
        );
        const cls =
          "flex min-h-touch w-full flex-wrap items-center gap-x-2.5 gap-y-1 rounded-card border border-warning/50 bg-warning-soft px-3 py-2 text-start text-sm font-medium";
        return item.to ? (
          <Link key={item.id} to={item.to} className={cls}>{inner}</Link>
        ) : (
          <button key={item.id} type="button" onClick={item.onAction} className={cls}>{inner}</button>
        );
      })}
    </section>
  );
}

function activityLine(item: MenuActivityItem): string {
  const title = item.title ?? "Menu change";
  const values =
    item.oldValue && item.newValue ? ` ${item.oldValue} → ${item.newValue}` : "";
  return `${title}${values}`;
}

function activityMeta(item: MenuActivityItem): string {
  const time = new Intl.DateTimeFormat("en-PK", { hour: "numeric", minute: "2-digit" }).format(
    new Date(item.occurredAtUtc),
  );
  return [
    item.isMine ? "You" : (item.actorName ?? "Someone"),
    item.actorRole ?? null,
    time,
    item.isLive ? "Customers see it now" : item.isLive === false ? "Draft — customers do not see it yet" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const ACTIVITY_FILTERS = [
  { value: "all", label: "All" },
  { value: "prices", label: "Prices" },
  { value: "sold", label: "Sold here" },
  { value: "menu", label: "Menu live" },
  { value: "check", label: "To check" },
] as const;

/** Changes today inside the Menu card: N new (other people only,
 *  server-counted) + check count, only Check (risk) rows inline —
 *  routine changes are one tap away in View all, not repeated on
 *  Dashboard. Absent when nothing changed; a failed read says so
 *  plainly instead of pretending quiet. */
export function ChangesToday({ enabled, card = false }: { enabled: boolean; card?: boolean }) {
  // Standalone card (branch manager without the Menu card): the
  // wrapper only exists when there is something to show — empty
  // activity still renders nothing, never an empty card.
  const wrap = (node: ReactNode) =>
    card ? (
      <section aria-label="Menu changes" className="flex min-w-0 flex-col gap-3 rounded-card border border-line border-t-[3px] border-t-brand bg-surface p-4 shadow-card md:col-span-2">
        {node}
      </section>
    ) : (
      <>{node}</>
    );
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<string>("all");
  const [seenBusy, setSeenBusy] = useState(false);
  const today = useQuery({
    queryKey: ["catalog", "activity", "today"],
    queryFn: catalogApi.activityToday,
    enabled,
    retry: false,
  });
  const list = useQuery({
    queryKey: ["catalog", "activity", "list", q.trim(), kind],
    queryFn: () => catalogApi.activityList({ q: q.trim() || undefined, kind }),
    enabled: enabled && drawerOpen,
    retry: false,
  });
  if (!enabled) return null;
  if (today.isLoading)
    return wrap(<p className="text-sm text-muted" role="status">Checking changes today…</p>);
  if (today.isError)
    return wrap(
      <p className="text-sm text-muted" role="note">
        Changes today could not be checked.{" "}
        <button type="button" className="font-semibold text-brand underline" onClick={() => void today.refetch()}>
          Try again
        </button>
      </p>,
    );
  const items = (today.data?.items ?? []).filter((i) => i.risk).slice(0, 3);
  const unseen = today.data?.unseenCount ?? today.data?.newCount ?? 0;
  const checkCount = today.data?.checkCount ?? 0;
  if (items.length === 0 && unseen === 0 && checkCount === 0) return null;

  const markSeen = async () => {
    setSeenBusy(true);
    try {
      await catalogApi.activitySeen();
      await queryClient.invalidateQueries({ queryKey: ["catalog", "activity"] });
    } finally {
      setSeenBusy(false);
    }
  };

  return wrap(
    <div className={card ? "" : "border-t border-line pt-3"}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="inline-flex items-center gap-1.5 text-sm font-bold">
          <History className="h-4 w-4 text-brand" aria-hidden /> Changes today
        </h3>
        {unseen > 0 ? (
          <span className="rounded-full bg-info-soft px-2 py-0.5 text-xs font-bold text-info">
            {unseen} new
          </span>
        ) : null}
        {checkCount > 0 ? (
          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-bold text-warning">
            {checkCount} to check
          </span>
        ) : null}
        <span className="ms-auto flex flex-wrap gap-2">
          <button
            type="button"
            className="inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
            onClick={() => setDrawerOpen(true)}
          >
            View all changes
          </button>
          {unseen > 0 ? (
            <button
              type="button"
              disabled={seenBusy}
              className="inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
              onClick={() => void markSeen()}
            >
              {seenBusy ? "Marking…" : "Mark seen"}
            </button>
          ) : null}
        </span>
      </div>
      <ul className="mt-1.5 divide-y divide-line">
        {items.map((item) => (
          <li key={item.id} className="py-1.5 text-sm">
            <span className="font-semibold">{activityLine(item)}</span>
            {item.risk ? (
              <span className="ms-2 rounded bg-warning-soft px-1.5 py-px text-[11.5px] font-extrabold text-warning">
                Check
              </span>
            ) : null}
            <span className="block text-[13px] text-muted">{activityMeta(item)}</span>
          </li>
        ))}
      </ul>

      <Dialog
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Menu & price changes"
        mobileSheet
        footer={
          <div className="flex gap-2">
            {unseen > 0 ? (
              <Button variant="outline" size="lg" className="min-h-touch flex-1" disabled={seenBusy} onClick={() => void markSeen()}>
                Mark seen
              </Button>
            ) : null}
            <Button variant="outline" size="lg" className="min-h-touch flex-1" onClick={() => setDrawerOpen(false)}>
              Close
            </Button>
          </div>
        }
      >
        <div className="relative">
          <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand" aria-hidden />
          <Input
            aria-label="Search changes by food, branch or person"
            placeholder="Search food, branch or person…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="min-h-touch ps-10"
          />
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Change kind">
          {ACTIVITY_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              aria-pressed={kind === f.value}
              onClick={() => setKind(f.value)}
              className={cn(
                "min-h-touch rounded-control border px-3 text-sm font-semibold lg:min-h-[40px]",
                kind === f.value
                  ? "border-brand bg-brand-soft text-brand-deep"
                  : "border-strong/50 bg-surface hover:bg-brand-soft/60",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        {list.isLoading ? (
          <p className="mt-3 text-sm text-muted" role="status">Loading changes…</p>
        ) : list.isError ? (
          <div className="mt-3">
            <ErrorState message={problemMessage(list.error)} onRetry={() => void list.refetch()} />
          </div>
        ) : (list.data?.items ?? []).length === 0 ? (
          <p className="mt-3 text-sm text-muted">No changes match.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {(list.data?.items ?? []).map((item) => (
              <li key={item.id} className="py-2 text-sm">
                <span className="font-semibold">{activityLine(item)}</span>
                {item.risk ? (
                  <span className="ms-2 rounded bg-warning-soft px-1.5 py-px text-[11.5px] font-extrabold text-warning">
                    Check
                  </span>
                ) : null}
                <span className="block text-[13px] text-muted">{activityMeta(item)}</span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  );
}

export interface BranchTodayRow {
  id: string;
  name: string;
  /** Plain state word: Open / Paused / Closed… */
  state: string;
  attention: boolean;
}

/** Branches today: one summary line + attention branches only
 *  (paused / not open). Normal open branches are not repeated as
 *  cards; searchable View all covers many branches. Tap = Today
 *  for that branch. */
export function BranchesToday({
  branches,
  selectedBranchId,
  onPick,
}: {
  branches: BranchTodayRow[];
  selectedBranchId: string | null;
  onPick: (branchId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const sorted = useMemo(
    () => [...branches].sort((a, b) => Number(b.attention) - Number(a.attention) || a.name.localeCompare(b.name)),
    [branches],
  );
  if (branches.length <= 1) return null;
  const shown = sorted.filter((b) => b.attention);
  const needle = q.trim().toLowerCase();
  const matched = needle ? sorted.filter((b) => b.name.toLowerCase().includes(needle)) : sorted;
  const chip = (b: BranchTodayRow) => (
    <button
      key={b.id}
      type="button"
      aria-pressed={selectedBranchId === b.id}
      onClick={() => {
        onPick(b.id);
        setOpen(false);
      }}
      className={cn(
        "flex min-h-touch min-w-0 items-center gap-2 rounded-control border px-3 py-1.5 text-start text-sm lg:min-h-[44px]",
        selectedBranchId === b.id
          ? "border-brand bg-brand-soft font-bold text-brand-deep"
          : "border-line bg-bg/40 hover:bg-brand-soft/60",
      )}
    >
      <MapPin className="h-4 w-4 shrink-0 text-brand" aria-hidden />
      <span className="min-w-0">
        <span className="block truncate font-semibold">{b.name}</span>
        <span className={cn("block text-xs", b.attention ? "font-bold text-warning" : "text-muted")}>
          {b.state}
        </span>
      </span>
    </button>
  );
  return (
    <section
      aria-label="Branches today"
      className="flex min-w-0 flex-col gap-2.5 rounded-card border border-line border-t-[3px] border-t-brand bg-surface p-4 shadow-card md:col-span-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex items-center gap-2 text-base font-bold">
          <MapPin className="h-[18px] w-[18px] text-brand" aria-hidden /> Branches today
        </h2>
        <span className="text-xs font-medium text-muted">
          {[
            `${branches.length} branches`,
            branches.some((b) => b.state === "Open")
              ? `${branches.filter((b) => b.state === "Open").length} open`
              : null,
            branches.some((b) => b.state === "Paused")
              ? `${branches.filter((b) => b.state === "Paused").length} paused`
              : null,
            branches.some((b) => b.attention && b.state !== "Paused")
              ? `${branches.filter((b) => b.attention && b.state !== "Paused").length} needs setup`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <button
          type="button"
          className="ms-auto inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
          onClick={() => setOpen(true)}
        >
          View all branches
        </button>
      </div>
      {shown.length > 0 ? (
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{shown.map(chip)}</div>
      ) : null}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="All branches"
        mobileSheet
        footer={
          <Button variant="outline" size="lg" className="min-h-touch w-full" onClick={() => setOpen(false)}>
            Close
          </Button>
        }
      >
        <p className="text-sm text-muted">Tap a branch to see Today for that branch.</p>
        <div className="relative mt-2">
          <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand" aria-hidden />
          <Input
            aria-label="Search branches"
            placeholder="Search branch…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="min-h-touch ps-10"
          />
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {matched.slice(0, 30).map(chip)}
        </div>
        {matched.length > 30 ? (
          <p className="mt-2 text-sm text-muted">
            Showing 30 of {matched.length} branches — type to narrow
          </p>
        ) : matched.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No branch matches “{q}”.</p>
        ) : null}
      </Dialog>
    </section>
  );
}

/** Team today: summary only (real members/limit). Attendance and
 *  on-duty are not recorded, so no role cards or absence claims. */
export function TeamToday({
  membersWord,
  employeesWord,
  branchName,
}: {
  membersWord: string | null;
  employeesWord: string | null;
  branchName: string | null;
}) {
  if (!membersWord && !employeesWord) return null;
  return (
    <section
      aria-label="Team today"
      className="flex min-w-0 flex-col gap-2.5 rounded-card border border-line border-t-[3px] border-t-brand bg-surface p-4 shadow-card md:col-span-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex items-center gap-2 text-base font-bold">
          <Users className="h-[18px] w-[18px] text-brand" aria-hidden /> Team today
        </h2>
        <Link
          to="/app/team"
          className="ms-auto inline-flex min-h-touch items-center font-semibold text-brand underline lg:min-h-control"
        >
          Open Team
        </Link>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {membersWord ? (
          <span>
            <b>{membersWord}</b> <span className="text-muted">people in this business</span>
          </span>
        ) : null}
        {employeesWord ? (
          <span>
            <b>{employeesWord}</b>{" "}
            <span className="text-muted">employees{branchName ? ` at ${branchName}` : " per branch"}</span>
          </span>
        ) : null}
      </div>
    </section>
  );
}

export interface SoldOutFood {
  id: string;
  name: string;
  isAvailable: boolean;
}

/** Mark sold out sheet: pick food → Today only (back tomorrow
 *  morning by itself) or Until I turn it on. */
export function MarkSoldOutSheet({
  open,
  onClose,
  foods,
  onMark,
}: {
  open: boolean;
  onClose: () => void;
  foods: SoldOutFood[];
  onMark: (food: SoldOutFood, mode: "today" | "until-turned-on") => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<SoldOutFood | null>(null);
  const [mode, setMode] = useState<"today" | "until-turned-on">("today");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const needle = q.trim().toLowerCase();
  const matched = foods.filter(
    (f) => f.isAvailable && (!needle || f.name.toLowerCase().includes(needle)),
  );
  const close = () => {
    setPicked(null);
    setQ("");
    setErr(null);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Mark sold out"
      mobileSheet
      footer={
        <div className="flex gap-2">
          <Button variant="outline" size="lg" className="min-h-touch flex-1" onClick={close}>
            Cancel
          </Button>
          <Button
            size="lg"
            className="min-h-touch flex-1"
            disabled={!picked || busy}
            onClick={() => {
              if (!picked) return;
              setBusy(true);
              setErr(null);
              void onMark(picked, mode)
                .then(close)
                .catch((e) =>
                    // Plain local errors (marked but not live yet)
                    // carry their own retry words; server problems
                    // go through problemMessage as everywhere.
                    setErr(
                      e instanceof Error && !(e as { code?: unknown }).code
                        ? e.message
                        : problemMessage(e),
                    ),
                  )
                .finally(() => setBusy(false));
            }}
          >
            {busy ? "Marking…" : "Mark sold out"}
          </Button>
        </div>
      }
    >
      <p className="text-sm text-muted">
        Customers cannot order it. Other foods keep selling. Menu shows “Sold out” — the food
        is not deleted.
      </p>
      <div className="relative mt-2">
        <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand" aria-hidden />
        <Input
          aria-label="Search food to mark sold out"
          placeholder="Search food…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-h-touch ps-10"
        />
      </div>
      <ul className="mt-2 max-h-56 divide-y divide-line overflow-y-auto">
        {matched.slice(0, 30).map((f) => (
          <li key={f.id}>
            <button
              type="button"
              aria-pressed={picked?.id === f.id}
              onClick={() => setPicked(f)}
              className={cn(
                "flex min-h-touch w-full items-center gap-2 px-2 py-1.5 text-start text-sm font-medium",
                picked?.id === f.id && "rounded-control bg-brand-soft font-bold text-brand-deep",
              )}
            >
              <OctagonX className="h-4 w-4 shrink-0 text-brand" aria-hidden />
              {f.name}
            </button>
          </li>
        ))}
        {matched.length === 0 ? (
          <li className="py-2 text-sm text-muted">No selling food matches.</li>
        ) : null}
      </ul>
      <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Sold out for how long">
        {(
          [
            { value: "today" as const, title: "Today only", body: "Back tomorrow morning by itself" },
            { value: "until-turned-on" as const, title: "Until I turn it on", body: "Stays sold out until you switch it back" },
          ]
        ).map((opt) => (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={mode === opt.value}
            onClick={() => setMode(opt.value)}
            className={cn(
              "min-h-touch rounded-control border px-3 py-2 text-start",
              mode === opt.value
                ? "border-brand bg-brand-soft text-brand-deep"
                : "border-strong/50 bg-surface hover:bg-brand-soft/60",
            )}
          >
            <span className="block text-sm font-bold">{opt.title}</span>
            <span className="block text-[13px] text-muted">{opt.body}</span>
          </button>
        ))}
      </div>
      {err ? (
        <p className="mt-2 text-sm font-medium text-danger" role="alert">{err}</p>
      ) : null}
    </Dialog>
  );
}

