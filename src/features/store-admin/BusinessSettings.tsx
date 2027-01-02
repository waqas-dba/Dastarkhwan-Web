import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { PERM } from "@/lib/permissions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  History,
  Info,
  List,
  Receipt,
  Search,
  Store as StoreIcon,
  Tag,
  Trash2,
  Truck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { ErrorState, SuccessNote, problemMessage } from "@/components/shared";
import { useBusyGuard } from "@/features/catalog/catalogUi";
import { usePlanGate } from "@/features/subscription/gate";
import { useCurrentTenant, usePermissions } from "@/lib/auth/useSession";
import { cn } from "@/lib/utils";
import { businessActivityApi, downloadCsv, storeApi, tenantApi, type BusinessActivityItem } from "./api";
import { ShopOwnerOnlyLock, ShopPrototypeCard } from "./shopPrototypeCard";

/**
 * Business account (owner approved prototype 2027-01-02): name for
 * bills (same as shop name by default — never typed again; different
 * legal name optional, empty = shop name), downloads, and unified
 * shop + menu activity, last 1 month by default with exact
 * pagination over the loaded range.
 *
 * Real contract notes: the tenant name is one stored string, so
 * "same" is stored by saving the shop name as the tenant name; there
 * is no backend sync if the shop name later changes in Details (the
 * card then honestly shows the names differ until saved again).
 * Activity is the owner-only unified endpoint
 * GET /store/business/activity (cursor pages, server search/kind/
 * branch/range, server totalCount + counts). Page numbers are exact
 * from totalCount; jumping to a page walks cursors from the nearest
 * visited page. CSV pages the same endpoint with the same filters.
 * No-plan does not lock this tab: profile/activity/downloads have no
 * entitlement gate on the backend and stay readable (prototype lock
 * would remove a real capability).
 */
export function BusinessSettings({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void } = {}) {
  const { can, canTenant, access, isLoading: accessLoading } = usePermissions();
  const tenant = useCurrentTenant();
  const tenantId = tenant?.tenantId ?? "";
  const gate = usePlanGate();
  if (!tenantId) return null;
  if (accessLoading && !access)
    return (
      <p className="text-sm text-muted" role="status">
        Checking who can open the business account…
      </p>
    );
  // Owner-only (prototype lock): real isOwner from GET /access/me,
  // never store.manage alone — a manager sees the lock, not a 403
  // page from the owner-only activity endpoint (review 2027-01-02).
  if (access?.isOwner !== true || !canTenant(PERM.storeManage))
    return (
      <ShopOwnerOnlyLock
        title="Business account is owner-only"
        body="Business name, downloads and full activity are whole-business records, so only the owner sees them. Branch work stays in Branches, Delivery and Tables & QR."
      />
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand-deep">Whole business</span>
        {gate.subscription?.planName ? (
          <span className="rounded-full bg-[#E8E4DA] px-2.5 py-1 text-xs font-bold text-[#5A5348]">
            {gate.subscription.planName} plan
          </span>
        ) : gate.state === "no-plan" ? (
          <span className="rounded-full bg-[#E8E4DA] px-2.5 py-1 text-xs font-bold text-[#5A5348]">No active plan</span>
        ) : null}
        <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
          <Info className="h-4 w-4 shrink-0 text-[#1D5C8A]" aria-hidden />
          <span>Bills use the shop name unless you add a different legal name. Plus downloads and who changed what.</span>
        </span>
      </div>
      {gate.state === "no-plan" ? (
        <p role="note" className="rounded-card border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-sm font-medium text-ink">
          No active plan — your business name, downloads and activity stay saved and readable here.
          Ordering and menu work need a plan that is on; see Plan &amp; bills.
        </p>
      ) : null}
      <div className="grid gap-2.5 sm:grid-cols-3">
        {[
          { icon: Building2, title: "Name for bills", sub: "Same as the shop name by default. Add a different legal name only if bills need it." },
          { icon: Download, title: "Download your data", sub: "Menu CSV for records or reimport. Orders download from Reports." },
          { icon: History, title: "Who changed what", sub: "Every shop and menu change — search, filter and page through thousands safely." },
        ].map((c) => (
          <div key={c.title} className="flex items-start gap-2.5 rounded-card border border-line bg-surface p-3">
            <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[8px] bg-brand-soft text-brand">
              <c.icon className="h-[18px] w-[18px]" aria-hidden />
            </span>
            <span>
              <b className="block text-sm text-ink">{c.title}</b>
              <span className="block text-xs font-semibold leading-snug text-muted">{c.sub}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
        <div className="space-y-3">
          {can(PERM.tenantsRead) ? (
            <BusinessProfile tenantId={tenantId} canUpdate={can(PERM.tenantsUpdate)} onDirtyChange={onDirtyChange} />
          ) : null}
          <Downloads canMenu={canTenant(PERM.catalogManage)} />
        </div>
        {canTenant(PERM.storeManage) ? (
          <UnifiedActivity />
        ) : null}
      </div>
    </div>
  );
}

function BusinessProfile({
  tenantId,
  canUpdate,
  onDirtyChange,
}: {
  tenantId: string;
  canUpdate: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { busy, guard } = useBusyGuard();
  const profile = useQuery({
    queryKey: ["tenants", tenantId, "profile"],
    queryFn: () => tenantApi.getTenant(tenantId),
  });
  const store = useQuery({ queryKey: ["store"], queryFn: storeApi.getStore, retry: false });
  const shopName = store.data?.name?.trim() ?? "";
  const savedName = profile.data?.name?.trim() ?? "";
  const savedLegal = savedName && shopName && savedName !== shopName ? savedName : "";
  const [mode, setMode] = useState<"same" | "different" | null>(null);
  const [legal, setLegal] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const effectiveMode = mode ?? (savedLegal ? "different" : "same");
  const effectiveLegal = mode === null && savedLegal ? savedLegal : legal;
  const legalTrim = effectiveLegal.trim();
  const nameError =
    effectiveMode === "different" && legalTrim.length > 200
      ? "Legal name can be at most 200 characters — or clear it to use the shop name."
      : null;
  const dirty =
    !!profile.data &&
    (effectiveMode === "same" ? savedLegal !== "" : legalTrim !== savedLegal);
  useEffect(() => {
    onDirtyChange?.(dirty);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- report value only
  }, [dirty]);

  const save = () =>
    void guard(async () => {
      setErr(null);
      setMsg(null);
      try {
        const next = effectiveMode === "same" || !legalTrim ? shopName : legalTrim;
        if (!next) throw new Error("Shop name is not loaded yet — try again in a moment.");
        await tenantApi.updateTenant(tenantId, next);
        setMode(next === shopName ? "same" : "different");
        setLegal(next === shopName ? "" : next);
        setMsg(next === shopName ? "Saved — bills will use the shop name." : "Legal name saved — bills will use it.");
        await queryClient.invalidateQueries({ queryKey: ["tenants"] });
      } catch (e) {
        setErr(e instanceof Error && !(e as { code?: unknown }).code ? e.message : problemMessage(e));
      }
    });

  const suspended = profile.data?.status === "Suspended";
  return (
    <div className="space-y-3">
      {suspended ? (
        <div role="alert" className="flex items-start gap-2.5 rounded-card border border-warning/50 bg-warning/10 px-3.5 py-3 text-sm font-medium text-ink">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
          <span>
            <b>Account suspended by Dastarkhwan — contact support.</b>
            {profile.data?.statusReason ? ` ${profile.data.statusReason}` : ""} Your name, downloads
            and activity below are still readable.
          </span>
        </div>
      ) : null}
      <ShopPrototypeCard
        title="Name for bills"
        subtitle="Same as shop name by default — do not type it again"
        icon={<Building2 aria-hidden />}
        chip={profile.data ? businessStatusWords(profile.data.status) : undefined}
        chipTone={suspended ? "amber" : "green"}
      >
        {profile.isError ? (
          <ErrorState message={problemMessage(profile.error)} onRetry={() => void profile.refetch()} />
        ) : profile.isLoading || store.isLoading ? (
          <p className="text-sm text-muted" role="status">Loading business name…</p>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted">
              Whole business — used for bills and records. Customers see your shop name from Details.
            </p>
            {msg ? <SuccessNote>{msg}</SuccessNote> : null}
            {err ? <ErrorState message={err} /> : null}
            <div className="flex items-center gap-2.5 rounded-card border border-brand/25 bg-brand-soft px-3 py-2.5">
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[8px] bg-surface text-brand">
                <StoreIcon className="h-[18px] w-[18px]" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[15px] text-ink">{shopName || "Shop name not set"}</b>
                <span className="block text-xs font-semibold text-muted">Shop name from Details · customers see this</span>
              </span>
              <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-bold", savedLegal ? "bg-[#F7E8C8] text-[#7A5410]" : "bg-surface text-brand-deep")}>
                {savedLegal ? "Different legal name" : "Same name"}
              </span>
            </div>
            <p className="text-xs font-semibold text-muted">
              Bills and records use the shop name automatically. If you change the shop name in
              Details, save here again so bills follow it.
            </p>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Name for bills">
              {[
                { value: "same" as const, label: "Same as shop name", sub: "Recommended · nothing to fill" },
                { value: "different" as const, label: "Different legal name", sub: "Optional · only if bills need it" },
              ].map((choice) => (
                <label
                  key={choice.value}
                  className={cn(
                    "flex min-h-touch cursor-pointer items-start gap-2 rounded-card border p-2.5 text-sm font-bold text-ink",
                    effectiveMode === choice.value ? "border-brand bg-brand-soft" : "border-line bg-surface",
                  )}
                >
                  <input
                    type="radio"
                    name="nameMode"
                    value={choice.value}
                    checked={effectiveMode === choice.value}
                    disabled={!canUpdate}
                    onChange={() => {
                      setMode(choice.value);
                      if (choice.value === "different" && !legal) setLegal(savedLegal);
                    }}
                    className="mt-0.5 h-[18px] w-[18px] shrink-0 accent-[rgb(var(--color-brand))]"
                  />
                  <span>
                    {choice.label}
                    <small className="block text-xs font-semibold text-muted">{choice.sub}</small>
                  </span>
                </label>
              ))}
            </div>
            {effectiveMode === "different" ? (
              <div>
                <label className="mb-1 block text-sm font-bold text-ink" htmlFor="bizName">
                  Legal name for bills <span className="font-normal text-muted">(optional)</span>
                </label>
                <p className="mb-2 text-xs font-semibold text-muted">
                  Only if the registered name is different. Example: {shopName || "Thori Foods"} (Pvt)
                  Ltd. Leave empty to use the shop name — empty is fine, no error.
                </p>
                <Input
                  id="bizName"
                  value={effectiveLegal}
                  onChange={(e) => { setMode("different"); setLegal(e.target.value); }}
                  placeholder={`Example: ${shopName || "Thori Foods"} (Pvt) Ltd`}
                  autoComplete="organization"
                  disabled={!canUpdate}
                  aria-invalid={!!nameError}
                />
                {nameError ? (
                  <p role="alert" className="mt-1.5 text-xs font-bold text-danger">{nameError}</p>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2.5">
              {canUpdate && dirty ? (
                <Button disabled={busy || !!nameError} onClick={save}>
                  {busy ? "Saving…" : effectiveMode === "same" ? "Use shop name" : "Save legal name"}
                </Button>
              ) : null}
              <span className="text-xs font-bold text-muted" role="status">
                {nameError
                  ? "Fix or clear the legal name to save"
                  : dirty
                    ? effectiveMode === "same"
                      ? "Unsaved — bills will go back to the shop name"
                      : "Unsaved changes"
                    : savedLegal
                      ? "All saved — bills use the legal name"
                      : "All saved — bills use the shop name"}
              </span>
            </div>
          </div>
        )}
      </ShopPrototypeCard>
    </div>
  );
}

function Downloads({ canMenu }: { canMenu: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  const { busy, guard } = useBusyGuard();
  const row = (
    icon: React.ReactNode,
    title: string,
    sub: string,
    action: React.ReactNode,
  ) => (
    <div className="flex items-center gap-2.5 border-b border-line py-2.5 last:border-b-0">
      <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[8px] bg-brand-soft text-brand">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-sm text-ink">{title}</b>
        <span className="block text-xs font-semibold text-muted">{sub}</span>
      </span>
      {action}
    </div>
  );
  return (
    <ShopPrototypeCard title="Downloads" subtitle="Files for your records" icon={<Download aria-hidden />}>
      {err ? <div className="mb-3"><ErrorState message={err} /></div> : null}
      {canMenu
        ? row(
            <List className="h-[18px] w-[18px]" aria-hidden />,
            "Menu (CSV)",
            "All foods and prices · reimport uses full prices",
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                void guard(async () => {
                  try {
                    await downloadCsv("/catalog/export.csv", "dastarkhwan-menu.csv");
                  } catch (e) {
                    setErr(problemMessage(e));
                  }
                })
              }
            >
              Download
            </Button>,
          )
        : null}
      {row(
        <History className="h-[18px] w-[18px]" aria-hidden />,
        "Activity (CSV)",
        "Filtered activity below — use the Download button there",
        <a
          href="#business-activity"
          className="inline-flex min-h-touch items-center rounded-control border border-line px-3 text-sm font-semibold text-ink lg:min-h-[40px]"
        >
          Go to activity
        </a>,
      )}
      {row(
        <Receipt className="h-[18px] w-[18px]" aria-hidden />,
        "Orders",
        "Order downloads live in Reports",
        <Link
          to="/app/reports"
          className="inline-flex min-h-touch items-center rounded-control border border-line px-3 text-sm font-semibold text-ink lg:min-h-[40px]"
        >
          Open Reports
        </Link>,
      )}
    </ShopPrototypeCard>
  );
}

type ActivityCat = "menu" | "shop" | "price" | "deleted";
interface ActivityRow {
  id: string;
  cat: ActivityCat;
  title: string;
  detail: string;
  branchName: string | null;
  who: string;
  role: string | null;
  at: string;
}

const FILTERS: { value: "all" | ActivityCat; label: string }[] = [
  { value: "all", label: "All" },
  { value: "menu", label: "Menu" },
  { value: "shop", label: "Shop" },
  { value: "price", label: "Prices" },
  { value: "deleted", label: "Deleted" },
];

function activityRow(item: BusinessActivityItem): ActivityRow {
  const cat: ActivityCat = item.isDeleted
    ? "deleted"
    : item.category === "price" || item.category === "prices"
      ? "price"
      : item.category === "shop" || item.source === "shop"
        ? "shop"
        : "menu";
  return {
    id: item.id,
    cat,
    title: item.title ?? "Change",
    detail: [
      item.oldValue && item.newValue ? `${item.oldValue} → ${item.newValue}` : null,
      item.detail,
      item.isLive ? "Customers see it now" : item.isLive === false ? "Draft — customers do not see it yet" : null,
      item.branchName ? `${item.branchName} branch` : null,
    ].filter(Boolean).join(" · "),
    branchName: item.branchName ?? null,
    who: item.isMine ? "You" : (item.actorName ?? "Team member"),
    role: item.actorRole ?? null,
    at: item.occurredAtUtc,
  };
}

function UnifiedActivity() {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [branchId, setBranchId] = useState("");
  const [range, setRange] = useState("30");
  const [filter, setFilter] = useState<"all" | ActivityCat>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [goPage, setGoPage] = useState("");
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvNote, setCsvNote] = useState<string | null>(null);
  // Cursor for each visited page (page 1 = null). Reset whenever the
  // filter set changes; jumping walks forward from the nearest known.
  const cursors = useRef<Map<number, string | null>>(new Map([[1, null]]));
  const filterKey = `${debouncedQ}|${branchId}|${range}|${filter}|${pageSize}`;
  const lastFilterKey = useRef(filterKey);
  if (lastFilterKey.current !== filterKey) {
    lastFilterKey.current = filterKey;
    cursors.current = new Map([[1, null]]);
  }
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(q.trim()), 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const branches = useQuery({
    queryKey: ["store", "branches", "summary"],
    queryFn: storeApi.listBranchSummaries,
    retry: false,
  });

  const activity = useQuery({
    queryKey: ["business", "activity", filterKey, page],
    retry: false,
    queryFn: async () => {
      let startPage = 1;
      for (const p of cursors.current.keys()) if (p <= page && p > startPage) startPage = p;
      let cursor = cursors.current.get(startPage) ?? null;
      let data = await businessActivityApi.list({
        cursor, q: debouncedQ || undefined, kind: filter,
        branchId: branchId || undefined, range, pageSize,
      });
      for (let p = startPage; p < page; p++) {
        cursors.current.set(p + 1, data.nextCursor ?? null);
        if (!data.nextCursor) break;
        cursor = data.nextCursor;
        data = await businessActivityApi.list({
          cursor, q: debouncedQ || undefined, kind: filter,
          branchId: branchId || undefined, range, pageSize,
        });
      }
      if (data.nextCursor) cursors.current.set(page + 1, data.nextCursor);
      return data;
    },
  });

  const total = activity.data?.totalCount ?? 0;
  const counts = activity.data?.counts;
  const slice = (activity.data?.items ?? []).map(activityRow);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pages);
  const start = (safePage - 1) * pageSize;
  const filtersOn = !!q || !!branchId || range !== "30" || filter !== "all";
  const clearAll = () => {
    setQ(""); setBranchId(""); setRange("30"); setFilter("all"); setPage(1);
  };
  const resetPage = () => setPage(1);

  const downloadActivityCsv = async () => {
    setCsvBusy(true);
    setCsvNote("Preparing download…");
    try {
      const rows: ActivityRow[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 400; i++) {
        const data = await businessActivityApi.list({
          cursor, q: debouncedQ || undefined, kind: filter,
          branchId: branchId || undefined, range, pageSize: 50,
        });
        rows.push(...(data.items ?? []).map(activityRow));
        setCsvNote(`Preparing download… ${rows.length.toLocaleString()} changes so far`);
        cursor = data.nextCursor ?? null;
        if (!cursor) break;
      }
      const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
      const lines = [
        "When,Change,Detail,Branch,Who,Role,Kind",
        ...rows.map((r) =>
          [new Date(r.at).toISOString(), r.title, r.detail, r.branchName ?? "", r.who, r.role ?? "", r.cat]
            .map(esc).join(","),
        ),
      ];
      const blob = new Blob([lines.join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = window.document.createElement("a");
      a.href = url;
      a.download = "dastarkhwan-activity.csv";
      a.click();
      URL.revokeObjectURL(url);
      setCsvNote(`Downloaded ${rows.length.toLocaleString()} filtered changes.`);
    } catch {
      setCsvNote("Download did not finish — please try again.");
    } finally {
      setCsvBusy(false);
    }
  };

  const dayLabel = (iso: string) => {
    const d = new Date(iso);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dd = new Date(d);
    dd.setHours(0, 0, 0, 0);
    const diff = Math.round((today.getTime() - dd.getTime()) / 864e5);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return d.toLocaleDateString("en-PK", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  };

  const pageWindow: (number | "…")[] = [];
  {
    const nums = new Set<number>([1, pages, safePage - 1, safePage, safePage + 1]);
    let prev = 0;
    for (const n of [...nums].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b)) {
      if (prev && n - prev > 1) pageWindow.push("…");
      pageWindow.push(n);
      prev = n;
    }
  }

  const catIcon = (cat: ActivityCat) =>
    cat === "price" ? <Tag className="h-4 w-4" aria-hidden />
    : cat === "deleted" ? <Trash2 className="h-4 w-4" aria-hidden />
    : cat === "shop" ? <Truck className="h-4 w-4" aria-hidden />
    : <Eye className="h-4 w-4" aria-hidden />;
  const catTag = (cat: ActivityCat) =>
    cat === "price" ? <span className="rounded-full bg-[#F7E8C8] px-2 py-0.5 text-[11px] font-extrabold text-[#7A5410]">Price</span>
    : cat === "deleted" ? <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-extrabold text-danger">Deleted</span>
    : cat === "shop" ? <span className="rounded-full bg-[#E8E4DA] px-2 py-0.5 text-[11px] font-extrabold text-[#5A5348]">Shop</span>
    : <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-extrabold text-brand-deep">Menu</span>;

  let lastDay = "";
  return (
    <div id="business-activity">
      <ShopPrototypeCard
        title="Who changed what"
        subtitle="Shop and menu activity — newest first"
        icon={<History aria-hidden />}
        chip={activity.data ? `${(counts?.all ?? total).toLocaleString()} changes` : undefined}
        chipTone="grey"
      >
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="relative sm:col-span-2 lg:col-span-1">
              <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted" aria-hidden />
              <Input
                type="search"
                aria-label="Search activity"
                placeholder="Search food, branch, person…"
                value={q}
                onChange={(e) => { setQ(e.target.value); resetPage(); }}
                className="min-h-touch ps-10"
              />
            </div>
            <SearchableSelect
              id="activityBranch"
              label="Branch"
              value={branchId}
              placeholder="All branches"
              options={[
                { value: "", label: "All branches" },
                ...(branches.data ?? []).map((b) => ({ value: b.id, label: b.name })),
              ]}
              onChange={(v) => { setBranchId(v); resetPage(); }}
              maxShown={30}
              moreNoun="branches"
            />
            <div>
              <label htmlFor="activityRange" className="mb-1 block text-label text-ink">Time</label>
              <Select
                id="activityRange"
                value={range}
                onChange={(e) => { setRange(e.target.value); resetPage(); }}
                className="min-h-touch w-full"
              >
                <option value="30">Last 1 month</option>
                <option value="today">Today</option>
                <option value="7">Last 7 days</option>
                <option value="90">Last 3 months — load older</option>
                <option value="all">All time — load older</option>
              </Select>
            </div>
          </div>
          <p role="note" className="flex items-start gap-2 rounded-card border border-line bg-brand-soft px-3 py-2 text-xs font-semibold text-brand-deep">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />
            <span>
              {range === "30" ? (
                <><b>Last 1 month only.</b> Older changes are not loaded, so this page stays fast.
                Pick <b>Last 3 months</b> or <b>All time</b> above only when you need older changes.</>
              ) : range === "all" ? (
                <><b>All time loaded on your request.</b> Changes are fetched page by page — the full
                history is never downloaded at once.</>
              ) : (
                <><b>Older changes loaded on your request.</b> Changes are fetched page by page.</>
              )}
            </span>
          </p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Activity kind">
            {FILTERS.map((f) => {
              const n = counts ? counts[f.value] : undefined;
              return (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={filter === f.value}
                  onClick={() => { setFilter(f.value); resetPage(); }}
                  className={cn(
                    "inline-flex min-h-touch items-center gap-1.5 rounded-full border px-3 text-xs font-bold lg:min-h-[36px]",
                    filter === f.value
                      ? "border-brand bg-brand text-white"
                      : "border-line bg-surface text-muted",
                  )}
                >
                  {f.label}{n != null ? <span className="font-semibold opacity-75">{n.toLocaleString()}</span> : null}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-sm font-bold text-ink" role="status">
              {activity.isLoading
                ? "Loading changes…"
                : total
                  ? `Showing ${(start + 1).toLocaleString()}–${(start + slice.length).toLocaleString()} of ${total.toLocaleString()} changes`
                  : "No changes found"}
            </span>
            <span className="text-xs font-semibold text-muted">
              {filtersOn ? "· filters on" : "· newest first"}
            </span>
            <span className="ms-auto flex flex-wrap gap-2">
              {filtersOn ? (
                <Button variant="outline" size="sm" className="min-h-touch lg:min-h-[36px]" onClick={clearAll}>
                  Clear search &amp; filters
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                className="min-h-touch lg:min-h-[36px]"
                disabled={total === 0 || csvBusy}
                onClick={() => void downloadActivityCsv()}
              >
                <Download className="h-4 w-4" aria-hidden /> Activity (CSV)
              </Button>
            </span>
          </div>

          {activity.isError ? (
            <ErrorState message={problemMessage(activity.error)} onRetry={() => void activity.refetch()} />
          ) : activity.isLoading ? (
            <p className="py-6 text-center text-sm text-muted" role="status">Loading changes…</p>
          ) : slice.length === 0 ? (
            <div className="py-7 text-center">
              <b className="block text-[15px] text-ink">Nothing matches</b>
              <p className="mt-1 text-sm font-semibold text-muted">Try a different word, branch or time.</p>
              <Button variant="outline" className="mt-3" onClick={clearAll}>
                Clear search &amp; filters
              </Button>
            </div>
          ) : (
            <div>
              {slice.map((r) => {
                const dl = dayLabel(r.at);
                const head = dl !== lastDay ? dl : null;
                lastDay = dl;
                return (
                  <div key={r.id}>
                    {head ? (
                      <p className="mb-0.5 mt-2.5 rounded-[5px] bg-brand-soft px-2.5 py-1 text-xs font-extrabold text-brand-deep">
                        {head}
                      </p>
                    ) : null}
                    <div className="flex items-start gap-2.5 border-b border-line px-0.5 py-2.5 last:border-b-0">
                      <span
                        className={cn(
                          "flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px]",
                          r.cat === "price" ? "bg-[#F7E8C8] text-[#7A5410]"
                          : r.cat === "deleted" ? "bg-danger-soft text-danger"
                          : "bg-brand-soft text-brand",
                        )}
                      >
                        {catIcon(r.cat)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <b className="text-sm text-ink">{r.title}</b> {catTag(r.cat)}
                        {r.detail ? (
                          <span className="block text-xs font-semibold text-muted">{r.detail}</span>
                        ) : null}
                      </span>
                      <span className="shrink-0 text-right text-xs font-semibold text-muted">
                        <span className="font-bold text-ink">{r.who}</span>
                        {r.role ? ` · ${r.role}` : ""}
                        <span className="block">
                          {new Date(r.at).toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit" })}
                        </span>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <nav aria-label="Activity pages" className="flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
            <span className="me-auto text-xs font-bold text-muted">
              Page {safePage.toLocaleString()} of {pages.toLocaleString()} · {total.toLocaleString()} changes
            </span>
            <button
              type="button"
              disabled={safePage <= 1}
              title={safePage <= 1 ? "Already on first page" : undefined}
              onClick={() => setPage(safePage - 1)}
              className="inline-flex min-h-touch min-w-[40px] items-center justify-center gap-1 rounded-control border border-line bg-surface px-2.5 text-sm font-bold disabled:opacity-40 lg:min-h-[40px]"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden /> Prev
            </button>
            {pageWindow.map((p, i) =>
              p === "…" ? (
                <span key={`dots-${i}`} aria-hidden>…</span>
              ) : (
                <button
                  key={p}
                  type="button"
                  aria-label={`Page ${p}`}
                  aria-current={p === safePage ? "page" : undefined}
                  onClick={() => setPage(p)}
                  className={cn(
                    "inline-flex min-h-touch min-w-[40px] items-center justify-center rounded-control border px-2.5 text-sm font-bold lg:min-h-[40px]",
                    p === safePage ? "border-brand bg-brand text-white" : "border-line bg-surface text-ink",
                  )}
                >
                  {p}
                </button>
              ),
            )}
            <button
              type="button"
              disabled={safePage >= pages}
              title={safePage >= pages ? "Already on last page" : undefined}
              onClick={() => setPage(safePage + 1)}
              className="inline-flex min-h-touch min-w-[40px] items-center justify-center gap-1 rounded-control border border-line bg-surface px-2.5 text-sm font-bold disabled:opacity-40 lg:min-h-[40px]"
            >
              Next <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
            <label className="flex items-center gap-1.5 text-xs font-bold text-muted">
              Per page
              <Select
                aria-label="Rows per page"
                value={String(pageSize)}
                onChange={(e) => { setPageSize(Number(e.target.value)); resetPage(); }}
                className="min-h-touch w-auto lg:min-h-[40px]"
              >
                {[10, 20, 50].map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </Select>
            </label>
            <span className="hidden items-center gap-1.5 md:flex">
              <Input
                aria-label="Go to page"
                placeholder="Page"
                inputMode="numeric"
                value={goPage}
                onChange={(e) => setGoPage(e.target.value)}
                className="min-h-touch w-16 text-center lg:min-h-[40px]"
              />
              <button
                type="button"
                className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-3 text-sm font-bold lg:min-h-[40px]"
                onClick={() => {
                  const v = Number.parseInt(goPage, 10);
                  if (v >= 1 && v <= pages) setPage(v);
                }}
              >
                Go
              </button>
            </span>
          </nav>
          <p className="flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Check className="h-3.5 w-3.5 text-brand" aria-hidden />
            {csvNote ?? `Activity (CSV) downloads all ${total.toLocaleString()} filtered changes, page by page.`}
          </p>
        </div>
      </ShopPrototypeCard>
    </div>
  );
}

/** Tenant (business account) status in plain words — the axis is named
 *  so it is never confused with shop open/paused or plan state. */
export function businessStatusWords(status: string | undefined): string {
  switch (status) {
    case "Active":
      return "Active";
    case "Pending":
      return "Waiting to start";
    case "Suspended":
      return "Suspended by Dastarkhwan — contact support";
    case "Archived":
      return "Closed";
    default:
      return status ? "Status unknown — ask support" : "Status not shown";
  }
}
