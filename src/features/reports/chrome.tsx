import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ChartColumn, Check, CreditCard, Lock, Store, Users, type LucideIcon,
} from "lucide-react";
import { PageHeader, SectionCard } from "@/components/shared";
import { Tabs } from "@/components/ui/tabs";
import { buttonClasses } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useBranch } from "@/lib/branch/BranchContext";
import { usePermissions } from "@/lib/auth/useSession";
import { PERM } from "@/lib/permissions";
import { usePlanGate } from "@/features/subscription/gate";

/**
 * Shared Reports & customers chrome (prototype 2026-12-31): one title
 * "Reports & customers" + plan chip + scope chip + (i), folder tabs
 * (desktop) / app tabs (tablet/phone) Reports | Customers, lock cards,
 * hero/KPI cards and the full prototype pager. New order + Alerts live
 * in the shell header (far right) — never duplicated here.
 */

export type ReportsTab = "reports" | "customers";

/** Scope words = query truth: tenant-wide = all branches, branch-only
 *  with several assigned = assigned branches, one branch = that branch. */
export function useScopeLabel(): string {
  const branchCtx = useBranch();
  const branches = branchCtx.branches ?? [];
  if (!branchCtx.isBranchOnly) {
    return branches.length === 1
      ? `${branches[0]!.name} branch only`
      : `All ${branches.length || ""} branches`.replace("  ", " ");
  }
  if (branches.length > 1) return `${branches.length} assigned branches`;
  return branches[0] ? `${branches[0].name} branch only` : "Your branch only";
}

export function ReportsCustomersHeader({ active }: { active: ReportsTab }) {
  const navigate = useNavigate();
  const gate = usePlanGate();
  const scope = useScopeLabel();
  const planName = gate.subscription?.planName;
  const noPlan = gate.state !== "loading" && gate.state !== "entitled";
  return (
    <>
      <PageHeader
        title="Reports & customers"
        icon={<ChartColumn aria-hidden />}
        subtitle="Sales reports and your customer book — shown only to the owner, managers and cashiers. All numbers come from your real orders, counted in Pakistan time."
        chip={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {noPlan ? (
              <span className="inline-flex items-center gap-1 font-semibold text-danger">
                <Lock className="h-3.5 w-3.5" aria-hidden /> No active plan
              </span>
            ) : planName ? (
              <span className="inline-flex items-center gap-1 font-semibold">
                <Check className="h-3.5 w-3.5" aria-hidden /> {planName} plan
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <Store className="h-3.5 w-3.5" aria-hidden /> {scope}
            </span>
          </span>
        }
      />
      <Tabs<ReportsTab>
        idPrefix="reports-customers"
        label="Reports and customers"
        variant="app"
        className="mb-3"
        items={[
          { value: "reports", label: "Reports", icon: ChartColumn },
          { value: "customers", label: "Customers", icon: Users },
        ]}
        value={active}
        onChange={(v) => navigate(v === "reports" ? "/app/reports" : "/app/customers")}
      />
    </>
  );
}

/** Prototype lock cards: wrong job, or no active plan. Returns null
 *  when the screen may show. Owner gets the Pay bill action. */
export function ReportsCustomersLock({ allowed }: { allowed: boolean }) {
  const gate = usePlanGate();
  const { canTenant } = usePermissions();
  const isOwnerLike = canTenant(PERM.subscriptionView);
  if (!allowed) {
    return (
      <SectionCard ariaLabel="Not for your job" className="mb-0">
        <LockIcon />
        <h2 className="mb-1 text-base font-semibold">
          Reports &amp; customers are for the owner, managers and cashiers
        </h2>
        <p className="text-sm text-muted">
          Sales money and customer phone numbers stay with those jobs. Ask the
          owner or a manager if you need a customer&apos;s details.
        </p>
      </SectionCard>
    );
  }
  if (gate.state !== "loading" && gate.state !== "entitled") {
    return (
      <SectionCard ariaLabel="No active plan" className="mb-0">
        <LockIcon />
        <h2 className="mb-1 text-base font-semibold">
          {isOwnerLike ? "Pay the bill to see reports again" : "Ask the owner to pay the bill"}
        </h2>
        <p className="mb-3 text-sm text-muted">
          There is no active plan, so reports and the customer book are paused.
          Your orders and customers are saved — nothing is deleted.
        </p>
        {isOwnerLike ? (
          <Link to="/app/subscription" className={buttonClasses()}>
            <CreditCard className="h-5 w-5" aria-hidden /> Pay bill
          </Link>
        ) : null}
      </SectionCard>
    );
  }
  return null;
}

/** True while the no-plan lock owns the screen (queries stay off). */
export function usePlanLocked(): boolean {
  const gate = usePlanGate();
  return gate.state !== "loading" && gate.state !== "entitled";
}

function LockIcon() {
  return (
    <span className="mb-2.5 grid h-[52px] w-[52px] place-items-center rounded-card bg-warning-soft text-warning" aria-hidden>
      <Lock className="h-[26px] w-[26px]" />
    </span>
  );
}

export function CardTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <h2 className="mb-1 flex items-center gap-2 text-[15.5px] font-semibold text-ink">
      <Icon className="h-[18px] w-[18px] shrink-0 text-brand" aria-hidden />
      {children}
    </h2>
  );
}

export function HeroCard({
  icon: Icon, title, value, children, className,
}: {
  icon: LucideIcon; title: ReactNode; value: ReactNode;
  children?: ReactNode; className?: string;
}) {
  return (
    <section
      aria-label={typeof title === "string" ? title : undefined}
      className={cn("rounded-card border border-brand bg-brand p-3.5 text-on-brand", className)}
    >
      <h2 className="flex items-center gap-2 text-[15.5px] font-semibold">
        <Icon className="h-[18px] w-[18px] shrink-0 text-accent" aria-hidden />
        {title}
      </h2>
      <p className="my-1 break-words text-[32px] font-extrabold leading-[1.1] max-sm:text-[28px]">
        {value}
      </p>
      {children}
    </section>
  );
}

export function KpiCard({
  icon: Icon, title, value, amber, children,
}: {
  icon: LucideIcon; title: ReactNode; value: ReactNode;
  amber?: boolean; children?: ReactNode;
}) {
  return (
    <SectionCard
      ariaLabel={typeof title === "string" ? title : undefined}
      variant={amber ? "warning" : "stat"}
      className="mb-0 min-w-0"
    >
      <CardTitle icon={Icon}>{title}</CardTitle>
      <p className="my-0.5 break-words text-2xl font-extrabold text-ink">{value}</p>
      {children}
    </SectionCard>
  );
}

/** Prototype pager: Showing a–b of N noun · ‹ Prev · page numbers ·
 *  Next › · per-page select · Go to page (hidden on phone). */
export function FullPager({
  page, pageSize, totalCount, noun, onPage, onPageSize, pageSizeOptions,
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  noun: string;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
  pageSizeOptions?: number[];
}) {
  const [goto, setGoto] = useState("");
  const pages = Math.max(1, Math.ceil(totalCount / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  if (totalCount === 0) return null;
  const from = (current - 1) * pageSize + 1;
  const to = Math.min(totalCount, current * pageSize);
  const nums: (number | "…")[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - current) <= 1) nums.push(p);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  const btn =
    "inline-flex min-h-touch min-w-[42px] items-center justify-center rounded-control border border-line bg-surface px-2.5 font-semibold text-ink disabled:opacity-40 lg:min-h-[42px]";
  return (
    <nav className="mt-3 flex flex-wrap items-center gap-1.5" aria-label={`${noun} pages`}>
      <span className="me-auto text-[13.5px] text-muted" role="status">
        Showing {from}–{to} of {totalCount.toLocaleString("en-PK")} {noun}
      </span>
      <button type="button" className={btn} disabled={current <= 1}
        aria-label="Previous page" onClick={() => onPage(current - 1)}>
        ‹ Prev
      </button>
      {nums.map((p, i) =>
        p === "…" ? (
          <span key={`e${i}`} className="text-muted" aria-hidden>…</span>
        ) : (
          <button key={p} type="button" aria-current={p === current ? "page" : undefined}
            className={cn(btn, p === current && "border-brand bg-brand text-on-brand")}
            onClick={() => onPage(p)}>
            {p}
          </button>
        ),
      )}
      <button type="button" className={btn} disabled={current >= pages}
        aria-label="Next page" onClick={() => onPage(current + 1)}>
        Next ›
      </button>
      {onPageSize && pageSizeOptions ? (
        <label className="inline-flex items-center gap-1.5 text-sm text-muted">
          Per page
          <Select
            aria-label={`Per page (${noun})`}
            value={String(pageSize)}
            onChange={(e) => onPageSize(Number(e.target.value))}
            className="min-h-touch w-auto lg:min-h-[42px]"
          >
            {pageSizeOptions.map((n) => (
              <option key={n} value={n}>{n}</option>
            ))}
          </Select>
        </label>
      ) : null}
      {pages > 1 ? (
        <span className="hidden items-center gap-1.5 sm:inline-flex">
          <input
            type="number" min={1} max={pages} value={goto}
            onChange={(e) => setGoto(e.target.value)}
            placeholder="Page" aria-label={`Go to page (${noun})`}
            className="min-h-touch w-16 rounded-control border border-line bg-surface px-2 lg:min-h-[42px]"
          />
          <button type="button" className={btn}
            onClick={() => {
              const v = Number(goto);
              if (v >= 1 && v <= pages) onPage(v);
            }}>
            Go
          </button>
        </span>
      ) : null}
    </nav>
  );
}
