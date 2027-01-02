import type { ReactNode } from "react";
import { Info, Lock } from "lucide-react";
import { Link } from "react-router-dom";
import { SeeAsCustomerLink } from "@/features/catalog/catalogUi";
import { usePlanGate } from "@/features/subscription/gate";
import { cn } from "@/lib/utils";

/** Prototype card anatomy shared by Shop > Details and Shop > Policies:
 *  soft-green header band, white icon in a 32px green box that never
 *  squeezes, title + plain subtitle, and a white state chip. */
export function ShopPrototypeCard({
  title,
  subtitle,
  icon,
  chip,
  chipTone = "green",
  children,
  className,
  bodyClassName,
}: {
  title: string;
  subtitle?: string;
  icon: ReactNode;
  chip?: string;
  chipTone?: "green" | "amber" | "blue" | "grey";
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const chipClass =
    chipTone === "amber"
      ? "bg-[#F7E8C8] text-[#7A5410]"
      : chipTone === "blue"
        ? "bg-[#DCEBF7] text-[#1D5C8A]"
        : chipTone === "grey"
          ? "bg-[#E8E4DA] text-[#5A5348]"
          : "bg-white text-brand-deep";
  return (
    <section className={cn("min-w-0 overflow-hidden rounded-card border border-line bg-surface", className)}>
      <div className="flex items-center gap-2.5 bg-[#DFECE3] px-3.5 py-2.5 dark:bg-brand-soft">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] bg-brand text-white [&>svg]:h-[18px] [&>svg]:w-[18px]">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-extrabold leading-tight text-ink">{title}</span>
          {subtitle ? <span className="block text-xs leading-snug text-muted">{subtitle}</span> : null}
        </span>
        {chip ? (
          <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-bold", chipClass)}>{chip}</span>
        ) : null}
      </div>
      <div className={cn("p-3.5", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Whole-shop + real plan chip + See as customer row. The workspace owns
 *  the page title and Shop tabs, so this row carries only what the
 *  prototype head adds beside them. The plan chip names the real plan;
 *  an unread plan shows nothing rather than an invented name. */
export function ShopWholeShopRow({ note }: { note: string }) {
  const gate = usePlanGate();
  const planName = gate.subscription?.planName?.trim();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="rounded-full bg-brand-soft px-2.5 py-1 text-xs font-bold text-brand-deep">Whole shop</span>
      {planName ? (
        <span className="rounded-full bg-[#F7E8C8] px-2.5 py-1 text-xs font-bold text-[#7A5410]">{planName}</span>
      ) : gate.state === "no-plan" ? (
        <span className="rounded-full bg-[#E8E4DA] px-2.5 py-1 text-xs font-bold text-[#5A5348]">No active plan</span>
      ) : null}
      <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
        <Info className="h-4 w-4 shrink-0 text-[#1D5C8A]" aria-hidden />
        <span>{note}</span>
      </span>
      <span className="ms-auto shrink-0">
        <SeeAsCustomerLink />
      </span>
    </div>
  );
}

/** Owner-only lock (prototype): manager/cashier never reach these tabs
 *  through Shop, but a direct render says plainly whose screen it is and
 *  where to go instead. No-plan is NOT locked here: shop profile and
 *  policies stay open without a plan (gate.ts + backend have no
 *  entitlement gate on them), so locking would remove a real capability. */
export function ShopOwnerOnlyLock({ title, body }: { title: string; body: string }) {
  return (
    <div className="mx-auto max-w-xl rounded-card border border-line bg-surface p-5 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#E8E4DA] text-[#5A5348]">
        <Lock className="h-6 w-6" aria-hidden />
      </span>
      <h2 className="mt-3 text-lg font-extrabold text-ink">{title}</h2>
      <p className="mt-1 text-sm text-muted">{body}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <Link
          to="/app/orders"
          className="inline-flex min-h-touch items-center rounded-control bg-brand px-4 text-sm font-bold text-white"
        >
          Open Orders
        </Link>
        <Link
          to="/app/store?tab=branches"
          className="inline-flex min-h-touch items-center rounded-control border border-line bg-surface px-4 text-sm font-bold text-ink"
        >
          Open Branches
        </Link>
      </div>
    </div>
  );
}
