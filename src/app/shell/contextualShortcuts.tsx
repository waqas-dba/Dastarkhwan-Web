import { Link } from "react-router-dom";
import {
  Banknote,
  ChefHat,
  ChevronRight,
  ClipboardList,
  CreditCard,
  OctagonX,
  Pause,
  QrCode,
  ReceiptText,
  Repeat,
  Search,
  Share2,
  ShoppingBag,
  Store as StoreIcon,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Contextual shortcuts (expert main-menu app prototype
 * 2027-01-02, prototype-main-menu-app.html): ONE row, maximum 4,
 * urgent first, OUTSIDE the main menu so the menu never moves.
 *
 * - Busy (real waiting orders): red urgent chip first, daily tasks
 *   fill the row. Setup/bill are quiet-time jobs — during service
 *   they never crowd out operational shortcuts.
 * - Quiet: setup/bill become the first chips, then daily tasks
 *   (Share menu is quiet-time, not daily service).
 * - Context = role + plan + busy/quiet + current screen. A
 *   needs-you chip pointing at the open screen is dropped; action
 *   shortcuts (Find, Sold out) stay.
 * - Never duplicates the header + New order / Alerts, never pins
 *   or reorders, no per-user storage. Every chip is permission-,
 *   plan- and branch-true: absent, never disabled/fake.
 * - Kitchen Basic / no plan: no fake shortcuts; owner no-plan =
 *   Pay bill only.
 */

export type ShortcutRole = "owner" | "manager" | "cashier" | "waiter" | "kitchen" | "staff";

export interface ShortcutPermissions {
  ordersView: boolean;
  /** catalog.manage tenant-wide or in the working branch. */
  catalogManage: boolean;
  /** Whole-business store.manage (share link / pause). */
  storeManageTenant: boolean;
  /** branches.manage in the working branch (pause). */
  branchesManage: boolean;
  paymentsConfirm: boolean;
  tablesView: boolean;
  kitchenView: boolean;
  subscriptionView: boolean;
}

export interface ContextualInput {
  role: ShortcutRole;
  /** Known no-plan family (no-plan/pending/suspended/ended). */
  planBlocked: boolean;
  /** Kitchen board known not included (Basic) for a kitchen person. */
  kitchenNotIncluded: boolean;
  /** Real waiting (pending confirmation) count in the working
   *  branch scope; null = unknown, never treated as busy or zero. */
  waitingCount: number | null;
  /** Quiet-time amber signals (real reads only). */
  setupDue: boolean;
  billDue: boolean;
  /** Home key of the open screen (orders/menu/shop/plan/…). */
  activeHome: string | null;
  permissions: ShortcutPermissions;
}

export interface ShortcutChip {
  id: string;
  kind: "need" | "daily";
  tone: "red" | "amber" | "daily";
  label: string;
  small: string;
  to: string;
  ariaLabel: string;
  icon: LucideIcon;
}

const DAILY: Record<
  string,
  { label: string; small: string; to: string; ariaLabel: string; icon: LucideIcon; allowed: (p: ShortcutPermissions) => boolean }
> = {
  find: {
    label: "Find order",
    small: "Orders",
    to: "/app/orders",
    ariaLabel: "Find order — search number, mobile or name",
    icon: Search,
    allowed: (p) => p.ordersView,
  },
  soldout: {
    label: "Sold out",
    small: "Menu",
    to: "/app/menu/products",
    ariaLabel: "Mark sold out — today only or until I turn it on",
    icon: OctagonX,
    allowed: (p) => p.catalogManage,
  },
  pause: {
    label: "Pause",
    small: "orders",
    to: "/app",
    ariaLabel: "Pause orders — 30 minutes, 1 hour or rest of today",
    icon: Pause,
    allowed: (p) => p.storeManageTenant || p.branchesManage,
  },
  share: {
    label: "Share menu",
    small: "Menu link",
    to: "/app/store?tab=online",
    ariaLabel: "Share menu — copy the shop link for customers",
    icon: Share2,
    allowed: (p) => p.storeManageTenant,
  },
  collect: {
    label: "Collect",
    small: "cash",
    to: "/app/orders?paymentStatus=0",
    ariaLabel: "Collect cash — cash still to collect",
    icon: Banknote,
    allowed: (p) => p.paymentsConfirm && p.ordersView,
  },
  bill: {
    label: "Bill asked",
    small: "Orders",
    to: "/app/tables",
    ariaLabel: "Bill asked — tables waiting for the bill",
    icon: ReceiptText,
    allowed: (p) => p.ordersView,
  },
  tables: {
    label: "Tables",
    small: "QR code",
    to: "/app/tables",
    ariaLabel: "Tables and QR — your branch tables",
    icon: QrCode,
    allowed: (p) => p.tablesView,
  },
  pickup: {
    label: "Pickup",
    small: "Orders",
    to: "/app/orders?status=3",
    ariaLabel: "Pickup orders — ready to hand over",
    icon: ShoppingBag,
    allowed: (p) => p.ordersView,
  },
  cooking: {
    label: "Cooking",
    small: "queue",
    to: "/app/kitchen",
    ariaLabel: "Cooking queue — orders to cook, in order",
    icon: ChefHat,
    allowed: (p) => p.kitchenView,
  },
};

function dailyIds(input: ContextualInput, busy: boolean): string[] {
  if (input.planBlocked) return [];
  switch (input.role) {
    case "kitchen":
      return input.kitchenNotIncluded ? [] : ["cooking"];
    case "cashier":
      return ["collect", "bill", "find", "pickup"];
    case "waiter":
      return ["tables", "bill", "pickup", "find"];
    default:
      return busy ? ["find", "soldout", "pause"] : ["find", "share", "soldout", "pause"];
  }
}

export function contextualShortcuts(input: ContextualInput): {
  busy: boolean;
  chips: ShortcutChip[];
} {
  const busy = (input.waitingCount ?? 0) > 0;
  if (input.planBlocked) {
    // Owner no-plan = Pay bill only; everyone else gets no fake row.
    if (input.role !== "owner" || !input.permissions.subscriptionView)
      return { busy, chips: [] };
    return {
      busy,
      chips: [
        {
          id: "plan",
          kind: "need",
          tone: "red",
          label: "Pay bill",
          small: "Plan & bills",
          to: "/app/subscription",
          ariaLabel: "Pay bill — go to Plan & bills",
          icon: CreditCard,
        },
      ],
    };
  }
  if (input.role === "kitchen" && input.kitchenNotIncluded) return { busy, chips: [] };

  const out: ShortcutChip[] = [];
  if (busy && input.permissions.ordersView && input.activeHome !== "orders") {
    const kitchen = input.role === "kitchen";
    out.push({
      id: "orders",
      kind: "need",
      tone: "red",
      label: `${input.waitingCount} waiting`,
      small: kitchen ? "Cooking" : "Orders",
      to: kitchen ? "/app/kitchen" : "/app/orders",
      ariaLabel: `${input.waitingCount} waiting — go to ${kitchen ? "Cooking" : "Orders"}`,
      icon: kitchen ? ChefHat : ClipboardList,
    });
  }
  if (!busy) {
    if (input.setupDue && input.role === "owner" && input.activeHome !== "shop")
      out.push({
        id: "shop",
        kind: "need",
        tone: "amber",
        label: "1 setup",
        small: "Shop",
        to: "/onboarding",
        ariaLabel: "1 setup — go to Shop setup",
        icon: StoreIcon,
      });
    if (input.billDue && input.permissions.subscriptionView && input.activeHome !== "plan")
      out.push({
        id: "plan",
        kind: "need",
        tone: "amber",
        label: "Bill due",
        small: "Plan & bills",
        to: "/app/subscription",
        ariaLabel: "Bill due — go to Plan & bills",
        icon: CreditCard,
      });
  }
  for (const id of dailyIds(input, busy)) {
    if (out.length >= 4) break;
    if (id === "cooking" && out.some((c) => c.id === "orders")) continue;
    const d = DAILY[id]!;
    if (!d.allowed(input.permissions)) continue;
    // Bill asked falls back to Orders when tables are not theirs.
    const to = id === "bill" && !input.permissions.tablesView ? "/app/orders" : d.to;
    out.push({ id, kind: "daily", tone: "daily", label: d.label, small: d.small, to, ariaLabel: d.ariaLabel, icon: d.icon });
  }
  return { busy, chips: out.slice(0, 4) };
}

/** Role kind from real role names + owner flag. A person with
 *  several jobs gets the widest daily set their roles carry;
 *  kitchen-only stays kitchen (Basic truth applies). */
export function shortcutRole(isOwner: boolean, roles: readonly string[]): ShortcutRole {
  if (isOwner) return "owner";
  const names = roles.map((r) => r.trim().toLowerCase());
  if (names.some((r) => r.includes("manager"))) return "manager";
  if (names.some((r) => r.includes("cashier"))) return "cashier";
  if (names.some((r) => r.includes("waiter"))) return "waiter";
  if (names.length > 0 && names.every((r) => r.includes("kitchen"))) return "kitchen";
  return "staff";
}

export function ContextualShortcutsBar({ input }: { input: ContextualInput }) {
  const { busy, chips } = contextualShortcuts(input);
  if (chips.length === 0) return null;
  const LabelIcon = busy ? Zap : Repeat;
  return (
    <section
      aria-label="Contextual shortcuts — urgent first, then daily use"
      data-contextual-shortcuts
      className="mb-3 rounded-card border border-line bg-surface p-1.5"
    >
      <div className="flex items-stretch gap-2">
        <span
          className={cn(
            "hidden w-[96px] shrink-0 flex-col justify-center gap-0.5 px-1 text-[10.5px] font-extrabold tracking-wide sm:flex",
            busy ? "text-warning" : "text-brand-deep",
          )}
        >
          <span className="flex items-center gap-1.5">
            <LabelIcon className="h-[15px] w-[15px] shrink-0" aria-hidden />
            {busy ? "NEEDS YOU NOW" : "DAILY USE"}
          </span>
          <small className={cn("text-[10px] font-semibold tracking-normal", busy ? "text-warning/80" : "text-muted")}>
            {busy ? "urgent first" : "quiet time"}
          </small>
        </span>
        <span
          className="grid min-w-0 flex-1 gap-1.5"
          style={{ gridTemplateColumns: `repeat(${chips.length}, minmax(0, 1fr))` }}
        >
          {chips.map((chip) => (
            <Link
              key={chip.id}
              to={chip.to}
              aria-label={chip.ariaLabel}
              data-shortcut={chip.id}
              className={cn(
                "flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 rounded-control border px-1 py-1.5 text-center text-ink transition active:scale-[0.98] sm:min-h-[48px] sm:flex-row sm:justify-start sm:gap-2.5 sm:px-2.5 sm:text-start",
                chip.tone === "red"
                  ? "border-danger/30 bg-danger/5"
                  : chip.tone === "amber"
                    ? "border-warning/40 bg-warning/5"
                    : "border-brand/25 bg-brand-soft/40",
              )}
            >
              <span
                className={cn(
                  "grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px]",
                  chip.tone === "red"
                    ? "bg-danger/10 text-danger"
                    : chip.tone === "amber"
                      ? "bg-warning/15 text-warning"
                      : "bg-brand-soft text-brand-deep",
                )}
              >
                <chip.icon className="h-[18px] w-[18px]" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <b className="block truncate text-[11px] leading-tight sm:text-[13.5px]">{chip.label}</b>
                <small className="block truncate text-[10px] text-muted sm:text-[11px]">{chip.small}</small>
              </span>
              <ChevronRight
                aria-hidden
                className={cn(
                  "hidden h-[18px] w-[18px] shrink-0 lg:block",
                  chip.tone === "red" ? "text-danger/60" : "text-brand/50",
                )}
              />
            </Link>
          ))}
        </span>
      </div>
    </section>
  );
}
