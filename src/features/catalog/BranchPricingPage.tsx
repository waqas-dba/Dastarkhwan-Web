import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  Check,
  Copy,
  Diamond,
  EyeOff,
  History,
  Layers,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Soup,
  Sparkles,
  X,
} from "lucide-react";
import { PERM } from "@/lib/permissions";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonPage } from "@/components/ui/misc";
import { Dialog } from "@/components/ui/dialog";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Alert,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PageHeader,
  problemMessage,
} from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi } from "@/features/store-admin/api";
import { usePlanGate } from "@/features/subscription/gate";
import {
  catalogApi,
  type BranchDifferencesBatchResult,
  type BranchModifierOverrideDto,
  type BranchOverrideDto,
  type MenuDetail,
  type MenuItemDto,
  type ModifierGroupDto,
  type ProductDto,
  type VariantDto,
} from "./api";
import {
  branchChoicePrice,
  branchStatusWord,
  builderHasVariants,
  builderPriceLeg,
  discountDraftOf,
  discountedPreview,
  parseMoney,
  primaryPublishedMenuId,
  sortByDisplayOrder,
} from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import { SeeAsCustomerLink, useZeroPriceConfirm } from "./catalogUi";
import { isLargePriceJump, useBranchChange, writeBranchOverride } from "./branchMenu";
import { useBranch } from "@/lib/branch/BranchContext";
import { DealBadge, DealComponentsLine, DiscountBadge } from "./productForm";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";

/**
 * Prices easy (owner approved prototype 2027-01-02,
 * prototype-prices-easy.html): the SAME anatomy as Foods — Your menu
 * head + Live chip + blue info + See as customer, shell tabs
 * (Foods · Extra choices · Deals · Prices), then guide strip, tools
 * right-aligned under the tabs, filters, smart tools, legend,
 * branch summary strip (never branch cards), group cards with the
 * soft-green band, aligned Menu price | Price here + Save | Sold
 * here columns. One shared menu; change only where this branch is
 * different. Every change saves and goes live straight away
 * ("Customers see it now") with Undo; smart tools preview →
 * confirm → Undo through ONE atomic batch endpoint.
 *
 * Roles (permission truth, never invented): catalog.manage in a
 * branch changes that branch (owner all, manager assigned only);
 * catalog.view is view-only (cashier); waiter/kitchen get a plain
 * no-Prices state. One branch in the whole shop = no Prices tab,
 * change the price in Foods. No active plan = locked, prices saved.
 */

type PublishScope =
  | { kind: "menu"; menuId: string }
  | { kind: "products"; productIds: readonly string[] }
  | { kind: "none"; note: string };

interface Marks {
  items?: readonly string[];
  sizes?: readonly string[];
  choices?: readonly string[];
}

/** Replay of the last change onto another branch (Apply to more
 *  branches). apply() performs the same write at that branch and
 *  returns its own Undo write, so a multi-branch apply can be undone
 *  as one change. */
interface Replay {
  label: string;
  apply: (branchId: string) => Promise<(() => Promise<void>) | undefined>;
  /** Branches this replay must never target (Copy: the source
   *  branch itself — copying a branch onto itself is not a change). */
  excludeBranchIds?: readonly string[];
}
interface LastChange {
  label: string;
  branchId: string;
  replay?: Replay;
}

type ActFn = (
  fn: () => Promise<unknown>,
  ok: string,
  scope: PublishScope,
  undo?: { write: () => Promise<void>; ok: string },
  marks?: Marks,
  replay?: Replay,
) => Promise<void>;

interface BranchLite {
  id: string;
  name: string;
  status: string | number;
  isMain: boolean;
}

type FilterKind = "all" | "diff" | "off";
type ViewKind = "list" | "compare";
type SmartKind = "copy" | "bulk" | "reset";

/** Row grid — prototype columns exactly, per breakpoint. */
const ROW_GRID =
  "grid items-center gap-x-2.5 px-3 " +
  "grid-cols-[minmax(195px,1fr)_140px_238px_78px] " +
  "max-[1100px]:grid-cols-[minmax(160px,1fr)_124px_222px_72px] " +
  "max-[900px]:grid-cols-[minmax(145px,1fr)_112px_204px_68px] max-[900px]:gap-x-2 max-[900px]:px-2.5 " +
  "max-[760px]:grid-cols-[112px_minmax(0,1fr)] max-[760px]:items-start max-[760px]:gap-x-2 max-[760px]:px-2.5 " +
  "max-[360px]:grid-cols-[96px_minmax(0,1fr)]";
const SAVE_CLS =
  "h-12 min-h-12 w-[88px] min-w-[88px] shrink-0 gap-1.5 px-4 text-[14px] whitespace-nowrap " +
  "max-[900px]:w-[84px] max-[900px]:min-w-[84px] max-[900px]:px-3.5 " +
  "max-[360px]:w-20 max-[360px]:min-w-20 max-[360px]:px-3";
const PRICE_INPUT_CLS =
  "h-12 min-h-12 w-full min-w-0 rounded-control border border-strong/50 bg-surface px-3 text-[15px] font-bold text-ink " +
  "outline-none focus:border-brand focus:shadow-[0_0_0_3px_rgb(var(--color-brand)/.2)] disabled:bg-warm/60 disabled:opacity-80";

function GroupIcon() {
  return (
    <span
      aria-hidden
      className="grid h-8 w-8 shrink-0 basis-8 place-items-center rounded-control bg-brand text-white"
    >
      <Layers className="h-[19px] w-[19px]" aria-hidden />
    </span>
  );
}

type TagKind = "same" | "diff" | "off" | "new";
const TAG_CLS: Record<TagKind, string> = {
  same: "bg-brand-soft text-brand-deep",
  diff: "bg-warning-soft text-warning",
  off: "bg-danger-soft text-danger",
  new: "bg-info-soft text-info",
};
function MiniTag({ kind, children }: { kind: TagKind; children: ReactNode }) {
  const Icon = kind === "same" ? Check : kind === "diff" ? Diamond : kind === "off" ? EyeOff : Sparkles;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-[3px] px-1.5 py-px text-[11.5px] font-extrabold leading-5",
        TAG_CLS[kind],
      )}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden />
      {children}
    </span>
  );
}

/** Narrow sold column: 52×38 tap switch + word under it (prototype).
 *  View-only keeps the switch, disabled — never a control the
 *  server would refuse presented as live. */
function SoldSwitch({
  checked,
  word,
  label,
  disabled,
  onToggle,
}: {
  checked: boolean;
  word: string;
  label: string;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <span className="grid justify-items-center gap-px">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
        className="relative h-[38px] w-[52px] shrink-0 rounded-full disabled:cursor-not-allowed disabled:opacity-45"
      >
        <span
          aria-hidden
          className={cn(
            "absolute inset-x-[5px] inset-y-[7px] rounded-full transition-colors",
            checked ? "bg-brand" : "bg-strong/50",
          )}
        />
        <span
          aria-hidden
          className={cn(
            "absolute top-[10px] h-[18px] w-[18px] rounded-full bg-white shadow transition-all",
            checked ? "start-[26px]" : "start-2",
          )}
        />
      </button>
      <span
        className={cn(
          "text-center text-[11px] font-extrabold leading-tight",
          checked ? "text-muted" : "text-danger",
        )}
      >
        {word}
      </span>
    </span>
  );
}

function idempotencyKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `prices-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export default function BranchPricingPage() {
  // Deep links from Foods / food editor land on the exact branch
  // and food (?branchId=&q=). Single menu: the serving menu opens
  // automatically, never picked (owner 2027-01-01).
  const [searchParams, setSearchParams] = useSearchParams();
  const permissions = usePermissions();
  const { canInBranch, canTenant } = permissions;
  const branchCtx = useBranch();
  const planBlocked = useMenuPlanBlocked();
  const gate = usePlanGate();
  const branches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const menuId = defaultMenu.data?.id ?? null;
  const detail = useQuery({
    queryKey: ["catalog", "menu", menuId],
    queryFn: () => catalogApi.getMenu(menuId as string),
    enabled: !!menuId,
  });
  const overrides = useQuery({
    queryKey: ["catalog", "menu-branch-overrides", menuId],
    queryFn: () => catalogApi.listMenuBranchOverrides(menuId as string),
    enabled: !!menuId,
  });
  const products = useQuery({ queryKey: ["catalog", "products", "all"], queryFn: () => catalogApi.listAllProducts() });
  const groups = useQuery({ queryKey: ["catalog", "modifier-groups"], queryFn: catalogApi.listModifierGroups });

  const [branchId, setBranchId] = useState<string | null>(searchParams.get("branchId"));
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [view, setView] = useState<ViewKind>("list");
  const [smart, setSmart] = useState<SmartKind | null>(null);
  const [changedItems, setChangedItems] = useState<ReadonlySet<string>>(new Set());
  const [changedSizes, setChangedSizes] = useState<ReadonlySet<string>>(new Set());
  const [changedChoices, setChangedChoices] = useState<ReadonlySet<string>>(new Set());
  const [focusFoodId, setFocusFoodId] = useState<string | null>(null);
  const branchChange = useBranchChange();
  const busy = branchChange.busy;

  // Only branches this person may access: owner all, manager /
  // cashier assigned only, never an unassigned branch, never All.
  const accessibleBranches: BranchLite[] = useMemo(() => {
    const summaries = branches.data ?? [];
    const mine = branchCtx.branches;
    if (mine.length > 0 && !branchCtx.isLoading) {
      const byId = new Map(summaries.map((b) => [b.id, b]));
      return mine.map((b) => {
        const s = byId.get(b.branchId);
        return { id: b.branchId, name: s?.name ?? b.name, status: s?.status ?? b.status, isMain: s?.isMain ?? b.isMain };
      });
    }
    return summaries.map((b) => ({ id: b.id, name: b.name, status: b.status, isMain: b.isMain }));
  }, [branches.data, branchCtx.branches, branchCtx.isLoading]);
  const shopBranchCount = branches.data?.length ?? branchCtx.branches.length;
  const branch: BranchLite | undefined =
    accessibleBranches.find((b) => b.id === branchId) ?? accessibleBranches[0];

  const roles = useMemo(() => {
    const all = [
      ...(permissions.access?.roles ?? []),
      ...branchCtx.branches.flatMap((b) => b.roles),
    ].map((r) => r.trim().toLowerCase());
    return new Set(all);
  }, [permissions.access, branchCtx.branches]);
  const isOwner = !!permissions.access?.isOwner;
  const canManageAny =
    canTenant(PERM.catalogManage) ||
    accessibleBranches.some((b) => canInBranch(PERM.catalogManage, b.id));
  const canViewAny =
    canTenant(PERM.catalogView) ||
    canTenant(PERM.catalogManage) ||
    accessibleBranches.some(
      (b) => canInBranch(PERM.catalogView, b.id) || canInBranch(PERM.catalogManage, b.id),
    );
  // Waiter/kitchen share catalog.view with cashier in the role
  // templates; the role name is the only truth that separates
  // "cashier can view" from "waiter/kitchen: no Prices".
  const waiterKitchenOnly =
    (roles.has("waiter") || roles.has("kitchen")) &&
    !roles.has("cashier") &&
    ![...roles].some((r) => r.includes("manager") || r.includes("owner")) &&
    !isOwner &&
    !canManageAny;
  const accessKnown = !permissions.isLoading && !!permissions.access;
  const noPrices = accessKnown && (!canViewAny || waiterKitchenOnly);
  const canManage = !!branch && canInBranch(PERM.catalogManage, branch.id) && !planBlocked;
  const viewOnly = !canManage && !planBlocked && canViewAny && !waiterKitchenOnly;

  const choiceOverrides = useQuery({
    queryKey: ["catalog", "branch-modifier-overrides", branch?.id],
    queryFn: () => catalogApi.listBranchModifierOverrides(branch?.id as string),
    enabled: !!branch?.id && shopBranchCount > 1 && !noPrices,
  });
  // Size differences per branch: exact while the branch count is
  // sane; with hundreds of branches only the picked branch loads
  // (compare says so plainly instead of firing 128 requests).
  const variantBranchIds =
    accessibleBranches.length <= 30
      ? accessibleBranches.map((b) => b.id)
      : branch
        ? [branch.id]
        : [];
  const variantQueries = useQueries({
    queries: variantBranchIds.map((id) => ({
      queryKey: ["catalog", "branch-variant-overrides", id],
      queryFn: () => catalogApi.listBranchVariantOverrides(id),
      enabled: shopBranchCount > 1 && !noPrices,
    })),
  });
  const variantOverridesByBranch = useMemo(() => {
    const map = new Map<string, { variantId: string; productId: string; price: number }[]>();
    variantBranchIds.forEach((id, i) => map.set(id, variantQueries[i]?.data ?? []));
    return map;
    // variantQueries identity changes per render; data refs are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variantBranchIds.join(","), variantQueries.map((q) => q.data).join("|")]);
  const variantLoadFailed = variantQueries.some((q) => q.isError);

  const productById = useMemo(() => {
    const map = new Map<string, ProductDto>();
    for (const p of products.data ?? []) map.set(p.id, p);
    return map;
  }, [products.data]);

  const sizedProductIds = useMemo(
    () => [
      ...new Set(
        (detail.data?.items ?? [])
          .filter((i) => builderHasVariants(i, i.variantFromPrice))
          .map((i) => i.productId),
      ),
    ],
    [detail.data],
  );
  const sizeDetails = useQueries({
    queries: sizedProductIds.map((productId) => ({
      queryKey: ["catalog", "product-detail", productId],
      queryFn: () => catalogApi.getProductDetail(productId),
    })),
  });
  const sizesByProduct = useMemo(() => {
    const map = new Map<string, VariantDto[]>();
    sizedProductIds.forEach((productId, i) => map.set(productId, sizeDetails[i]?.data?.variants ?? []));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizedProductIds.join(","), sizeDetails.map((q) => q.data).join("|")]);

  const applyMarks = (marks: Marks | undefined, add: boolean) => {
    if (!marks) return;
    const flip = (set: ReadonlySet<string>, ids?: readonly string[]) => {
      if (!ids?.length) return set;
      const next = new Set(set);
      ids.forEach((id) => (add ? next.add(id) : next.delete(id)));
      return next;
    };
    setChangedItems((s) => flip(s, marks.items));
    setChangedSizes((s) => flip(s, marks.sizes));
    setChangedChoices((s) => flip(s, marks.choices));
  };

  const [lastChange, setLastChange] = useState<LastChange | null>(null);

  /** Auto-live runner + changed-now blue mark; Undo removes it. The
   *  last successful write also feeds the Last change strip (Undo +
   *  Apply to more branches); undoing it clears the strip. */
  const act: ActFn = (fn, ok, scope, undo, marks, replay) =>
    branchChange.apply({
      write: async () => {
        await fn();
        applyMarks(marks, true);
        setLastChange({ label: ok, branchId: branch?.id ?? "", replay });
      },
      ok,
      scope,
      undoWrite: undo
        ? async () => {
            await undo.write();
            applyMarks(marks, false);
            setLastChange(null);
          }
        : undefined,
      undoOk: undo?.ok,
    });

  const pickBranch = (id: string) => {
    setBranchId(id);
    setLastChange(null);
    setChangedItems(new Set());
    setChangedSizes(new Set());
    setChangedChoices(new Set());
    const next = new URLSearchParams(searchParams);
    next.set("branchId", id);
    setSearchParams(next, { replace: true });
  };

  // Compare tap → Change prices, focused on that food.
  useEffect(() => {
    if (!focusFoodId || view !== "list") return;
    const row = document.querySelector<HTMLElement>(`[data-food-row="${CSS.escape(focusFoodId)}"]`);
    row?.scrollIntoView?.({ block: "center" });
    row?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    setFocusFoodId(null);
  }, [focusFoodId, view, search, filter]);

  // Truthful Live chip, same derivation as Foods.
  const menuList = menus.data ?? [];
  const primaryMenu = menuList.find((m) => m.id === primaryPublishedMenuId(menuList));
  const menuChip =
    menus.isLoading || menus.isError || !menus.data ? undefined : primaryMenu && !primaryMenu.hasUnpublishedChanges ? (
      <>
        <Check className="h-3.5 w-3.5" aria-hidden /> Live
      </>
    ) : primaryMenu ? (
      "Changes not live yet"
    ) : (
      "Not live yet"
    );

  const head = (
    <PageHeader
      compact
      title="Your menu"
      subtitle="Menu price is for all branches. Change Price here only where this branch is different — customers see it now, other branches stay the same. Not sold here hides a food at this branch only; Sold out today is in Foods."
      chip={menuChip}
      action={<SeeAsCustomerLink shortOnPhone size="tool" className="[&_svg]:max-sm:hidden" />}
    />
  );
  const toast = <PricesToast change={branchChange} />;

  if (branches.isLoading || menus.isLoading || defaultMenu.isLoading || permissions.isLoading) {
    return (
      <div>
        {head}
        <SkeletonPage />
      </div>
    );
  }

  if (noPrices) {
    const kitchenOnly = roles.has("kitchen") && !roles.has("waiter");
    return (
      <div>
        {head}
        <EmptyState
          kind="blocked"
          as="h2"
          title={`Prices is not for ${kitchenOnly ? "Kitchen" : roles.has("waiter") ? "Waiter" : "your job"}`}
          body={
            kitchenOnly
              ? "Owner and Manager change prices. Cashier can view. Use the Kitchen board for cooking."
              : "Owner and Manager change prices. Cashier can view. Use Orders for tables and pickup."
          }
          action={
            <Link
              to={kitchenOnly ? "/app/kitchen" : "/app/orders"}
              className={buttonClasses({ size: "compact" })}
            >
              {kitchenOnly ? "Open Kitchen" : "Open Orders"}
            </Link>
          }
        />
      </div>
    );
  }

  if (branches.data && shopBranchCount <= 1) {
    return (
      <div>
        {head}
        <EmptyState
          kind="waiting"
          as="h2"
          title={shopBranchCount === 0 ? "No branches yet" : "One branch — no Prices tab needed"}
          body={
            shopBranchCount === 0
              ? "Add a branch first. With one branch, every food has one price — change it in Foods."
              : "Every food has one price. Change it in Foods, customers see it."
          }
          action={
            <Link to="/app/menu/products" className={buttonClasses({ size: "compact" })}>
              Open Foods
            </Link>
          }
        />
      </div>
    );
  }

  if (planBlocked) {
    return (
      <div>
        {head}
        <div className="rounded-card border border-dashed border-strong/50 bg-surface p-4 text-center">
          <Lock className="mx-auto mb-2 h-6 w-6 text-muted" aria-hidden />
          <h2 className="text-body font-semibold text-ink">No active plan — Prices is locked</h2>
          <p className="mt-1 text-body text-muted">
            {isOwner || canTenant(PERM.subscriptionView)
              ? "Pay the bill to use menu and Prices again. Your prices are saved."
              : "Ask the owner to pay the bill. Your prices are saved."}
          </p>
          <div className="mx-auto mt-3 max-w-md text-start">
            <PlanMenuNote />
          </div>
        </div>
        {toast}
      </div>
    );
  }

  if (!branch) {
    return (
      <div>
        {head}
        {branches.isError ? (
          <ErrorState
            message={`Your branches could not be loaded. ${problemMessage(branches.error)}`}
            onRetry={() => void branches.refetch()}
          />
        ) : (
          <EmptyState
            kind="waiting"
            as="h2"
            title="No branch you can open"
            body="You are not assigned to a branch yet. Ask the owner to add you to a branch on the Team page."
          />
        )}
      </div>
    );
  }

  return (
    <PricesBody
      head={head}
      toast={toast}
      lastChange={lastChange}
      onUndoLast={branchChange.undo ? () => void branchChange.undo!.run() : null}
      clearLastChange={() => setLastChange(null)}
      branch={branch}
      accessibleBranches={accessibleBranches}
      pickBranch={pickBranch}
      search={search}
      setSearch={setSearch}
      filter={filter}
      setFilter={setFilter}
      view={view}
      setView={setView}
      smart={smart}
      setSmart={setSmart}
      canManage={canManage}
      viewOnly={viewOnly}
      isOwner={isOwner}
      tenantWide={branchCtx.hasTenantWideAccess}
      roles={roles}
      planName={gate.subscription?.planName ?? null}
      planEntitled={gate.state === "entitled"}
      menuId={menuId}
      detail={detail.data ?? null}
      detailLoading={detail.isLoading}
      detailError={detail.isError ? detail.error : null}
      onRetryDetail={() => void detail.refetch()}
      menusError={menus.isError || defaultMenu.isError ? (menus.error ?? defaultMenu.error) : null}
      onRetryMenus={() => { void menus.refetch(); void defaultMenu.refetch(); }}
      branchesError={branches.isError ? branches.error : null}
      onRetryBranches={() => void branches.refetch()}
      productsError={products.isError}
      overrides={overrides.data ?? []}
      overridesReady={!overrides.isLoading && !overrides.isError}
      overridesError={overrides.isError ? overrides.error : null}
      onRetryOverrides={() => void overrides.refetch()}
      productById={productById}
      sizesByProduct={sizesByProduct}
      variantOverridesByBranch={variantOverridesByBranch}
      variantLoadFailed={variantLoadFailed}
      groups={groups.data ?? []}
      groupsLoading={groups.isLoading}
      groupsError={groups.isError}
      onRetryGroups={() => void groups.refetch()}
      choiceOverrides={choiceOverrides.data ?? []}
      choiceReady={!choiceOverrides.isLoading && !choiceOverrides.isError}
      choiceError={choiceOverrides.isError}
      onRetryChoices={() => void choiceOverrides.refetch()}
      changedItems={changedItems}
      changedSizes={changedSizes}
      changedChoices={changedChoices}
      busy={busy}
      act={act}
      focusFood={(itemId, foodName) => {
        setView("list");
        setFilter("all");
        setSearch(foodName);
        setFocusFoodId(itemId);
      }}
    />
  );
}

/** Fixed toast: "Customers see it now" + Undo (prototype), above
 *  the phone bottom nav. Errors keep Retry + Undo. */
function PricesToast({ change }: { change: ReturnType<typeof useBranchChange> }) {
  if (!change.msg && !change.err) return null;
  const dismiss = () => {
    change.setMsg(null);
    change.setErr(null);
  };
  return (
    <div
      role={change.err ? "alert" : "status"}
      className="fixed bottom-24 left-1/2 z-toast flex w-[calc(100vw-24px)] max-w-xl -translate-x-1/2 flex-wrap items-center gap-x-3 gap-y-1 rounded-card bg-brand-fixed px-3.5 py-2.5 text-white shadow-pop sm:bottom-6"
    >
      <span className="min-w-0 flex-1 basis-48 text-sm font-semibold leading-snug">
        {change.err ?? change.msg}
      </span>
      {change.retry ? (
        <button
          type="button"
          disabled={change.busy}
          onClick={() => void change.retry?.run()}
          className="min-h-touch px-1 font-extrabold text-white underline underline-offset-4 disabled:opacity-50 lg:min-h-10"
        >
          {change.retry.label}
        </button>
      ) : null}
      {change.undo ? (
        <button
          type="button"
          disabled={change.busy}
          onClick={() => void change.undo?.run()}
          className="min-h-touch px-1 font-extrabold text-white underline underline-offset-4 disabled:opacity-50 lg:min-h-10"
        >
          {change.undo.label}
        </button>
      ) : null}
      <button
        type="button"
        aria-label="Close message"
        onClick={dismiss}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-control text-white/85 hover:bg-white/10"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

interface BodyProps {
  head: ReactNode;
  toast: ReactNode;
  lastChange: LastChange | null;
  onUndoLast: (() => void) | null;
  clearLastChange: () => void;
  branch: BranchLite;
  accessibleBranches: BranchLite[];
  pickBranch: (id: string) => void;
  search: string;
  setSearch: (v: string) => void;
  filter: FilterKind;
  setFilter: (v: FilterKind) => void;
  view: ViewKind;
  setView: (v: ViewKind) => void;
  smart: SmartKind | null;
  setSmart: (v: SmartKind | null) => void;
  canManage: boolean;
  viewOnly: boolean;
  isOwner: boolean;
  tenantWide: boolean;
  roles: ReadonlySet<string>;
  planName: string | null;
  planEntitled: boolean;
  menuId: string | null;
  detail: MenuDetail | null;
  detailLoading: boolean;
  detailError: unknown;
  onRetryDetail: () => void;
  menusError: unknown;
  onRetryMenus: () => void;
  branchesError: unknown;
  onRetryBranches: () => void;
  productsError: boolean;
  overrides: BranchOverrideDto[];
  overridesReady: boolean;
  overridesError: unknown;
  onRetryOverrides: () => void;
  productById: Map<string, ProductDto>;
  sizesByProduct: Map<string, VariantDto[]>;
  variantOverridesByBranch: Map<string, { variantId: string; productId: string; price: number }[]>;
  variantLoadFailed: boolean;
  groups: ModifierGroupDto[];
  groupsLoading: boolean;
  groupsError: boolean;
  onRetryGroups: () => void;
  choiceOverrides: BranchModifierOverrideDto[];
  choiceReady: boolean;
  choiceError: boolean;
  onRetryChoices: () => void;
  changedItems: ReadonlySet<string>;
  changedSizes: ReadonlySet<string>;
  changedChoices: ReadonlySet<string>;
  busy: boolean;
  act: ActFn;
  focusFood: (itemId: string, foodName: string) => void;
}

interface FoodState {
  item: MenuItemDto;
  product?: ProductDto;
  sized: boolean;
  menuPrice: number | null;
  override?: BranchOverrideDto;
  branchPrice: number | null;
  soldHere: boolean;
  priceDiff: boolean;
  sizeDiff: boolean;
  isDiff: boolean;
  isOff: boolean;
  soldAt: number;
}

function PricesBody(p: BodyProps) {
  const { branch, detail } = p;
  const needle = p.search.trim().toLowerCase();
  const items = useMemo(() => detail?.items ?? [], [detail]);
  const overrideOf = (itemId: string, branchId: string) =>
    p.overrides.find((o) => o.menuItemId === itemId && o.branchId === branchId);
  const sizeDiffAt = (productId: string, branchId: string) =>
    (p.variantOverridesByBranch.get(branchId) ?? []).some((o) => o.productId === productId);

  const foodState = (item: MenuItemDto, branchId: string): FoodState => {
    const product = p.productById.get(item.productId);
    const sized = builderHasVariants(item, item.variantFromPrice);
    const menuPrice = builderPriceLeg(item, product?.basePrice);
    const override = overrideOf(item.id, branchId);
    const branchPrice = override?.price ?? null;
    const priceDiff = !sized && branchPrice != null && branchPrice !== menuPrice;
    const sizeDiff = sized && sizeDiffAt(item.productId, branchId);
    return {
      item,
      product,
      sized,
      menuPrice,
      override,
      branchPrice,
      soldHere: override?.isAvailable ?? true,
      priceDiff,
      sizeDiff,
      isDiff: priceDiff || sizeDiff,
      isOff: override?.isAvailable === false,
      soldAt: p.accessibleBranches.filter(
        (b) => overrideOf(item.id, b.id)?.isAvailable !== false,
      ).length,
    };
  };

  const states = items.map((item) => foodState(item, branch.id));
  const diffCount = states.filter((s) => s.isDiff).length;
  const offCount = states.filter((s) => s.isOff).length;
  const soldCount = states.filter((s) => !s.isOff).length;
  const choiceDiffCount = p.choiceOverrides.length;
  const menuShowsHere =
    !detail || detail.branchIds.length === 0 || detail.branchIds.includes(branch.id);

  const matches = (s: FoodState) =>
    (!needle || s.item.productName.toLowerCase().includes(needle)) &&
    (p.filter === "all" || (p.filter === "diff" ? s.isDiff : s.isOff));
  const sections = sortByDisplayOrder(detail?.sections ?? []);
  const groupList: { id: string | null; name: string; isActive: boolean; all: FoodState[]; shown: FoodState[] }[] = [
    ...sections.map((sec) => {
      const all = states
        .filter((s) => (s.item.sectionId ?? null) === sec.id)
        .sort((a, b) => a.item.displayOrder - b.item.displayOrder);
      return { id: sec.id, name: sec.name, isActive: sec.isActive, all, shown: all.filter(matches) };
    }),
    ...(() => {
      const all = states
        .filter((s) => !s.item.sectionId || !sections.some((sec) => sec.id === s.item.sectionId))
        .sort((a, b) => a.item.displayOrder - b.item.displayOrder);
      return all.length
        ? [{ id: null, name: "Other foods", isActive: true, all, shown: all.filter(matches) }]
        : [];
    })(),
  ];

  const branchCounts = (branchId: string) => {
    let diff = 0;
    let off = 0;
    for (const item of items) {
      const s = foodState(item, branchId);
      if (s.isDiff) diff += 1;
      if (s.isOff) off += 1;
    }
    return { diff, off };
  };

  // Guide example from the first real priced food, clearly an
  // example; prototype Rs 800 → Rs 850 when nothing is priced yet.
  const exampleFood = states.find((s) => !s.sized && s.menuPrice != null && s.menuPrice > 0);
  const exampleMenu = exampleFood?.menuPrice ?? 800;
  const exampleBranchPrice = exampleMenu + 50;
  const exampleCurrency = exampleFood?.item.currency;

  const roleMeta = p.isOwner
    ? `Owner · all ${p.accessibleBranches.length} branches`
    : p.viewOnly
      ? `${p.roles.has("cashier") ? "Cashier · " : ""}view only`
      : p.tenantWide
        ? `All ${p.accessibleBranches.length} branches`
        : `Manager · ${p.accessibleBranches.length} assigned ${p.accessibleBranches.length === 1 ? "branch" : "branches"} only`;
  const planMeta = p.planName
    ? `${p.planName} plan${p.planEntitled ? " · Prices included" : ""}`
    : p.planEntitled
      ? "Prices included"
      : null;

  const setOverride = (s: FoodState, price: number | null, isAvailable: boolean, ok: string) => {
    if (!p.menuId) return;
    const menuId = p.menuId;
    const prev = { price: s.branchPrice, isAvailable: s.soldHere };
    void p.act(
      () => writeBranchOverride(menuId, s.item.id, branch.id, { price, isAvailable }, s.override),
      ok,
      { kind: "menu", menuId },
      {
        write: () => writeBranchOverride(menuId, s.item.id, branch.id, prev, undefined, true),
        ok: `${s.item.productName} at ${branch.name} is back how it was.`,
      },
      { items: [s.item.id] },
      {
        label: ok,
        apply: async (branchId) => {
          const existing = overrideOf(s.item.id, branchId);
          const prev = { price: existing?.price ?? null, isAvailable: existing?.isAvailable ?? true };
          await writeBranchOverride(menuId, s.item.id, branchId, { price, isAvailable }, existing, true);
          return () => writeBranchOverride(menuId, s.item.id, branchId, prev, undefined, true);
        },
      },
    );
  };

  const setGroupSoldHere = (groupStates: FoodState[], groupName: string, sold: boolean) => {
    if (!p.menuId) return;
    const menuId = p.menuId;
    void p.act(
      async () => {
        if (sold) {
          for (const s of groupStates) {
            if (!s.override || s.override.isAvailable) continue;
            if (s.override.price == null)
              await catalogApi.clearBranchOverride(menuId, s.item.id, branch.id, s.override.concurrencyStamp);
            else
              await catalogApi.setBranchOverride(menuId, s.item.id, branch.id, {
                price: s.override.price,
                isAvailable: true,
                ...(s.override.concurrencyStamp ? { concurrencyStamp: s.override.concurrencyStamp } : {}),
              });
          }
        } else {
          const ids = groupStates.filter((s) => !s.isOff).map((s) => s.item.id);
          for (let i = 0; i < ids.length; i += 200)
            await catalogApi.bulkAvailability({
              menuId,
              menuItemIds: ids.slice(i, i + 200),
              target: 5, // BulkAvailabilityTarget.BranchOverride
              isAvailable: false,
              branchId: branch.id,
            });
        }
      },
      sold
        ? `Everything in ${groupName} is sold at ${branch.name}.`
        : `${groupName} is not sold at ${branch.name}. Other branches still sell it.`,
      { kind: "menu", menuId },
      undefined,
      { items: groupStates.map((s) => s.item.id) },
    );
  };

  return (
    <div>
      {p.head}

      {/* Guide strip: scope + 1-2-3 + example, one compact strip. */}
      <div
        className="mb-2 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 rounded-card border border-line border-s-4 border-s-brand bg-surface px-3 py-2"
        role="note"
        aria-label={`Changing ${branch.name} only`}
      >
        <span className="font-extrabold text-brand-deep">
          {p.viewOnly ? `View only · ${branch.name}` : `Changing: ${branch.name} only`}
        </span>
        <ol className="flex flex-wrap items-center gap-x-3.5 gap-y-1 max-[760px]:hidden">
          {["Pick branch", "Find food", "Change difference"].map((step, i) => (
            <li key={step} className="flex items-center gap-1.5">
              <span aria-hidden className="grid h-[22px] w-[22px] place-items-center rounded-full bg-brand text-[12px] font-extrabold text-white">
                {i + 1}
              </span>
              <span className="text-[13px] font-bold text-ink">{step}</span>
            </li>
          ))}
        </ol>
        <span className="ms-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-control bg-[#DFECE3] px-2.5 py-1.5 text-[13px] font-semibold text-ink dark:bg-brand-soft max-[760px]:ms-0 max-[760px]:w-full max-[760px]:justify-center max-[760px]:text-[12px]">
          <span>Example: Menu all <b>{money(exampleMenu, exampleCurrency)}</b></span>
          <span aria-hidden className="font-extrabold text-brand">→</span>
          <span>{branch.name} <b>{money(exampleBranchPrice, exampleCurrency)}</b></span>
          <span aria-hidden>·</span>
          <span>Others <b>stay {money(exampleMenu, exampleCurrency)}</b></span>
        </span>
      </div>

      {p.branchesError ? (
        <div className="mb-2">
          <ErrorState
            message={`Your branches could not be loaded. ${problemMessage(p.branchesError)}`}
            onRetry={p.onRetryBranches}
          />
        </div>
      ) : null}
      {p.menusError ? (
        <div className="mb-2">
          <ErrorState
            message={`Your menu could not be loaded, so branch food prices cannot be shown. ${problemMessage(p.menusError)}`}
            onRetry={p.onRetryMenus}
          />
        </div>
      ) : null}
      {p.productsError ? (
        <div className="mb-2">
          <ErrorState message="Your foods list could not be loaded, so some prices may be missing below." />
        </div>
      ) : null}
      {p.viewOnly ? (
        <Alert tone="info" className="mb-2">
          You can look here. Changing prices needs menu permission — ask the owner or manager.
        </Alert>
      ) : null}

      {/* Tools right-aligned under the tabs (prototype grid). */}
      <div className="mb-1 grid grid-cols-[260px_260px_1fr] items-center gap-2 max-[1100px]:grid-cols-[220px_220px_1fr] max-[900px]:grid-cols-[1fr_1fr_1.45fr] max-[760px]:grid-cols-2">
        <div className="min-w-0">
          <SearchableSelect
            id="prices-branch"
            listLabel="Prices for branch"
            value={branch.id}
            onChange={p.pickBranch}
            placeholder="Pick branch"
            icon={MapPin}
            maxShown={30}
            moreNoun="branches"
            emptyText="No branch matches. Clear search."
            options={p.accessibleBranches.map((b) => {
              const c = branchCounts(b.id);
              const status = branchStatusWord(b.status);
              return {
                value: b.id,
                label: b.name,
                sub:
                  b.id === branch.id
                    ? "✓ Changing this branch"
                    : `${c.diff ? `◆ ${c.diff} diff` : "✓ same"}${c.off ? ` · ⊘ ${c.off} not sold` : ""}${status ? ` · ${status}` : ""}`,
              };
            })}
          />
          {!p.tenantWide && p.canManage ? (
            <span className="mt-1 inline-flex rounded bg-brand-soft px-2 py-0.5 text-[12px] font-bold text-brand-deep">
              You manage {p.accessibleBranches.length}{" "}
              {p.accessibleBranches.length === 1 ? "branch" : "branches"}
            </span>
          ) : null}
        </div>
        <div className="relative min-w-0">
          <Search className="absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-brand" aria-hidden />
          <Input
            id="prices-search"
            aria-label="Find a food"
            placeholder="Search food…"
            value={p.search}
            onChange={(e) => p.setSearch(e.target.value)}
            className="min-h-touch ps-10 lg:min-h-[42px]"
          />
        </div>
        <div
          role="group"
          aria-label="View"
          className="grid w-full max-w-[340px] grid-cols-2 justify-self-end overflow-hidden rounded-control border border-strong/50 bg-surface max-[900px]:max-w-none max-[760px]:col-span-2"
        >
          {(
            [
              { value: "list" as const, label: "Change prices" },
              { value: "compare" as const, label: "Compare branches" },
            ]
          ).map(({ value, label }, i) => (
            <button
              key={value}
              type="button"
              aria-pressed={p.view === value}
              onClick={() => p.setView(value)}
              className={cn(
                "min-h-touch whitespace-nowrap px-2 text-sm font-semibold transition active:scale-[.98] lg:min-h-[42px] max-[1100px]:px-1 max-[1100px]:text-[13px]",
                i > 0 && "border-s border-line",
                p.view === value ? "bg-brand font-bold text-on-brand" : "text-ink hover:bg-brand-soft",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {p.view === "list" ? (
        <>
          <div className="grid grid-cols-[repeat(3,150px)_1fr] items-center gap-1.5 max-[900px]:grid-cols-[repeat(3,132px)_1fr] max-[760px]:grid-cols-3">
            {(
              [
                { value: "all" as const, label: "All", icon: <Check className="h-3.5 w-3.5" aria-hidden /> },
                { value: "diff" as const, label: `Different · ${diffCount}`, icon: <Diamond className="h-3.5 w-3.5" aria-hidden /> },
                { value: "off" as const, label: `Not sold · ${offCount}`, icon: <EyeOff className="h-3.5 w-3.5" aria-hidden /> },
              ]
            ).map(({ value, label, icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={p.filter === value}
                onClick={() => p.setFilter(value)}
                className={cn(
                  "inline-flex min-h-touch items-center justify-center gap-1.5 whitespace-nowrap rounded-control border px-2 text-sm font-semibold transition active:scale-[.98] lg:min-h-10 max-[360px]:px-1 max-[360px]:text-[12px]",
                  p.filter === value
                    ? "border-brand bg-brand-soft font-bold text-brand-deep"
                    : "border-strong/50 bg-surface text-ink hover:bg-brand-soft/60",
                )}
              >
                {icon}
                {label}
              </button>
            ))}
            <span className="text-end text-sm font-semibold text-muted max-[760px]:col-span-3 max-[760px]:text-center max-[760px]:text-[12.5px]" role="status">
              {diffCount} different · {offCount} not sold · rest same at {branch.name}
            </span>
          </div>

          {p.canManage ? (
            <div className="mt-2 grid grid-cols-[auto_repeat(4,1fr)] items-stretch gap-1.5 max-[900px]:grid-cols-2" role="group" aria-label="Smart tools">
              <span className="self-center text-[13px] font-extrabold text-brand-deep max-[900px]:col-span-2">
                Smart tools
              </span>
              <Button
                variant="outline"
                size="tool"
                aria-pressed={p.filter === "diff"}
                onClick={() => p.setFilter(p.filter === "diff" ? "all" : "diff")}
                className="min-h-touch h-full px-2 text-[13px] leading-tight lg:min-h-[42px] min-[901px]:whitespace-nowrap max-[900px]:text-[13px]"
              >
                <Diamond className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                {p.filter === "diff" ? "Show all foods" : "Show only differences"}
              </Button>
              <Button
                variant="outline"
                size="tool"
                disabled={p.busy || !p.overridesReady || p.accessibleBranches.length < 2}
                onClick={() => p.setSmart("copy")}
                className="min-h-touch h-full px-2 text-[13px] leading-tight lg:min-h-[42px] min-[901px]:whitespace-nowrap max-[900px]:text-[13px]"
              >
                <Copy className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                Copy differences from branch
              </Button>
              <Button
                variant="outline"
                size="tool"
                disabled={p.busy || !p.overridesReady}
                onClick={() => p.setSmart("bulk")}
                className="min-h-touch h-full px-2 text-[13px] leading-tight lg:min-h-[42px] min-[901px]:whitespace-nowrap max-[900px]:text-[13px]"
              >
                <SlidersHorizontal className="h-4 w-4 shrink-0 text-brand" aria-hidden />
                Bulk price change
              </Button>
              <Button
                variant="outlineDanger"
                size="tool"
                disabled={p.busy || !p.overridesReady}
                onClick={() => p.setSmart("reset")}
                className="min-h-touch h-full px-2 text-[13px] leading-tight lg:min-h-[42px] min-[901px]:whitespace-nowrap max-[900px]:text-[13px]"
              >
                <RotateCcw className="h-4 w-4 shrink-0" aria-hidden />
                Reset this branch
              </Button>
            </div>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 px-0.5" aria-label="What the colours mean">
            <span className="text-[12px] font-bold text-muted">Colours:</span>
            <span className="inline-flex items-center gap-1 text-[12px] font-bold text-brand-deep">
              <Check className="h-3.5 w-3.5" aria-hidden /> Same
            </span>
            <span className="inline-flex items-center gap-1 text-[12px] font-bold text-warning">
              <Diamond className="h-3.5 w-3.5" aria-hidden /> Different here
            </span>
            <span className="inline-flex items-center gap-1 text-[12px] font-bold text-danger">
              <EyeOff className="h-3.5 w-3.5" aria-hidden /> Not sold here
            </span>
            <span className="inline-flex items-center gap-1 text-[12px] font-bold text-info">
              <Sparkles className="h-3.5 w-3.5" aria-hidden /> Changed now
            </span>
          </div>
        </>
      ) : null}

      {/* Branch summary strip — no branch cards, ever. */}
      <section
        aria-label="Branch summary"
        className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-card border border-line bg-surface px-3 py-2 text-[13px]"
      >
        <span className="inline-flex items-center gap-1.5 font-extrabold text-brand-deep">
          <MapPin className="h-[17px] w-[17px] text-brand" aria-hidden />
          {branch.name}
        </span>
        <span className="inline-flex flex-wrap gap-x-3 gap-y-0.5 text-muted">
          <span><b className="text-brand-deep">Sold {soldCount} of {states.length}</b> foods</span>
          <span>◆ {diffCount} different</span>
          <span>⊘ {offCount} not sold</span>
        </span>
        <span className="ms-auto text-[12px] font-semibold text-muted max-[900px]:ms-0 max-[900px]:w-full">
          {[planMeta, roleMeta].filter(Boolean).join(" · ")}
          {!p.tenantWide ? " · unassigned branches not shown" : ""}
        </span>
      </section>

      {p.canManage ? (
        <LastChangeStrip
          lastChange={p.lastChange}
          branch={branch}
          accessibleBranches={p.accessibleBranches}
          menuId={p.menuId}
          busy={p.busy}
          act={p.act}
          onUndoLast={p.onUndoLast}
          clearLastChange={p.clearLastChange}
        />
      ) : null}

      {!menuShowsHere ? (
        <p className="mt-2 text-sm font-medium text-warning" role="note">
          This menu is not shown at {branch.name} yet, so customers there do not see these foods.
        </p>
      ) : null}
      {p.detailError ? (
        <div className="mt-3">
          <ErrorState message={problemMessage(p.detailError)} onRetry={p.onRetryDetail} />
        </div>
      ) : null}
      {p.overridesError ? (
        <div className="mt-3">
          <ErrorState
            message={`${branch.name} prices could not be loaded. Nothing can be changed until they load.`}
            onRetry={p.onRetryOverrides}
          />
        </div>
      ) : null}
      {p.variantLoadFailed ? (
        <p className="mt-2 text-sm font-medium text-warning" role="alert">
          Size prices for a branch could not be loaded, so size differences may be missing below.
        </p>
      ) : null}
      {p.detailLoading ? <SkeletonPage /> : null}

      {detail && p.menuId ? (
        p.view === "compare" ? (
          <CompareView
            branch={branch}
            accessibleBranches={p.accessibleBranches}
            groupList={groupList.map((g) => ({
              ...g,
              shown: g.all.filter((s) => !needle || s.item.productName.toLowerCase().includes(needle)),
            }))}
            foodState={foodState}
            sizeCountsExact={p.accessibleBranches.length <= 30}
            onPick={p.focusFood}
          />
        ) : (
          <>
            {groupList.map((g) => {
              if ((needle || p.filter !== "all") && g.shown.length === 0) return null;
              const gDiff = g.all.filter((s) => s.isDiff).length;
              const gOff = g.all.filter((s) => s.isOff).length;
              return (
                <section
                  key={g.id ?? "__other"}
                  aria-label={`${g.name} prices at ${branch.name}`}
                  className="mt-3 overflow-hidden rounded-card border border-line bg-surface"
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-brand/20 bg-[#DFECE3] px-3 py-2 dark:bg-brand-soft">
                    <GroupIcon />
                    <h2 className="whitespace-nowrap text-[17px] font-extrabold leading-snug text-brand-deep">
                      {g.name}
                    </h2>
                    <span className="whitespace-nowrap rounded border border-brand/30 bg-surface px-2 py-0.5 text-[12px] font-bold text-brand-deep">
                      {g.shown.length} {g.shown.length === 1 ? "food" : "foods"}
                    </span>
                    {!g.isActive ? (
                      <span className="rounded border border-warning/50 bg-warning-soft px-2 py-0.5 text-[12px] font-bold text-ink">
                        Not showing
                      </span>
                    ) : null}
                    <span className="text-[13px] font-semibold text-muted max-[760px]:order-3 max-[760px]:w-full max-[360px]:text-[11.5px]">
                      {gDiff || gOff
                        ? `${gDiff ? `${gDiff} different here` : ""}${gDiff && gOff ? " · " : ""}${gOff ? `${gOff} not sold here` : ""}`
                        : `Same at ${branch.name}`}
                    </span>
                    {p.canManage && g.all.length > 0 ? (
                      <span className="ms-auto inline-flex flex-wrap gap-1">
                        {g.all.some((s) => !s.isOff) ? (
                          <Button
                            size="compact"
                            variant="ghost"
                            disabled={!p.overridesReady || p.busy}
                            onClick={() => setGroupSoldHere(g.all, g.name, false)}
                            className="text-[12.5px] font-bold text-brand-deep"
                          >
                            Not sold here (whole group)
                          </Button>
                        ) : null}
                        {g.all.some((s) => s.isOff) ? (
                          <Button
                            size="compact"
                            variant="ghost"
                            disabled={!p.overridesReady || p.busy}
                            onClick={() => setGroupSoldHere(g.all, g.name, true)}
                            className="text-[12.5px] font-bold text-brand-deep"
                          >
                            Sell whole group here
                          </Button>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                  <div aria-hidden className={cn(ROW_GRID, "min-h-[34px] border-b border-line bg-warm/70 max-[760px]:hidden")}>
                    <span className="text-[12px] font-bold uppercase tracking-[0.02em] text-muted">Food</span>
                    <span className="text-[12px] font-bold uppercase tracking-[0.02em] text-muted">Menu price · all</span>
                    <span className="text-[12px] font-bold uppercase tracking-[0.02em] text-muted">Price at {branch.name}</span>
                    <span className="text-center text-[12px] font-bold uppercase tracking-[0.02em] text-muted">Sold here</span>
                  </div>
                  {g.shown.map((s) => (
                    <FoodRow
                      key={`${branch.id}-${s.item.id}`}
                      s={s}
                      branch={branch}
                      totalBranches={p.accessibleBranches.length}
                      canManage={p.canManage}
                      ready={p.overridesReady && !p.busy}
                      busy={p.busy}
                      changed={p.changedItems.has(s.item.id)}
                      changedSizes={p.changedSizes}
                      sizes={p.sizesByProduct.get(s.item.productId) ?? []}
                      variantOverrides={p.variantOverridesByBranch.get(branch.id) ?? []}
                      act={p.act}
                      onToggleSold={() =>
                        setOverride(
                          s,
                          s.branchPrice,
                          !s.soldHere,
                          !s.soldHere
                            ? `${s.item.productName} is sold at ${branch.name} again.`
                            : `${s.item.productName} is not sold at ${branch.name}. Other branches still sell it.`,
                        )
                      }
                      onSavePrice={(value) =>
                        setOverride(
                          s,
                          value === s.menuPrice ? null : value,
                          s.soldHere,
                          `${s.item.productName} at ${branch.name} is now ${money(value, s.item.currency)}. Other branches stay ${s.menuPrice != null ? money(s.menuPrice, s.item.currency) : "the menu price"}.`,
                        )
                      }
                      onResetPrice={() =>
                        setOverride(
                          s,
                          null,
                          s.soldHere,
                          `${s.item.productName} at ${branch.name} uses the menu price again.`,
                        )
                      }
                    />
                  ))}
                  {g.shown.length === 0 ? (
                    <p className="px-3 py-3 text-sm text-muted">Nothing in this group yet.</p>
                  ) : null}
                </section>
              );
            })}
            {states.length > 0 && groupList.every((g) => g.shown.length === 0) ? (
              <p className="mt-3 text-sm text-muted" role="status">
                No food matches. Clear search or choose All.
              </p>
            ) : null}
            {states.length === 0 ? (
              <EmptyState
                kind="first-run"
                title="No foods on your menu yet"
                body="Add foods in Foods first. Their prices show here for each branch."
                action={
                  <Link to="/app/menu/products" className={buttonClasses({ size: "compact" })}>
                    Open Foods
                  </Link>
                }
              />
            ) : null}

            <ExtraChoices
              branch={branch}
              groups={p.groups}
              groupsLoading={p.groupsLoading}
              groupsError={p.groupsError}
              onRetryGroups={p.onRetryGroups}
              choiceOverrides={p.choiceOverrides}
              choiceReady={p.choiceReady && !p.busy}
              choiceError={p.choiceError}
              onRetryChoices={p.onRetryChoices}
              search={needle}
              filter={p.filter}
              canManage={p.canManage}
              busy={p.busy}
              changedChoices={p.changedChoices}
              diffCount={choiceDiffCount}
              act={p.act}
            />
            <p className="mt-3 text-sm text-muted" role="note">
              Sold out today is different: the food shows on the menu but cannot order today.
              Change that in Foods. Here, <b>Not sold here</b> hides the food at {branch.name} only.
            </p>
          </>
        )
      ) : null}

      {p.smart && p.menuId ? (
        <SmartDialog
          kind={p.smart}
          menuId={p.menuId}
          branch={branch}
          accessibleBranches={p.accessibleBranches}
          sections={sections}
          states={states}
          foodState={foodState}
          sizesByProduct={p.sizesByProduct}
          variantOverridesByBranch={p.variantOverridesByBranch}
          choiceDiffCount={choiceDiffCount}
          busy={p.busy}
          act={p.act}
          onClose={() => p.setSmart(null)}
        />
      ) : null}
      {p.toast}
    </div>
  );
}

/** One price cell: input + Save on the same 48px line, reserved
 *  26px under-price line (Use menu price only on different rows,
 *  error swaps in place — rows never jump). */
function PriceCell({
  label,
  initial,
  canManage,
  ready,
  busy,
  different,
  changed,
  onSave,
  onReset,
  zeroMessage,
  jumpFrom,
  jumpBody,
}: {
  label: string;
  initial: number | null;
  canManage: boolean;
  ready: boolean;
  busy: boolean;
  different: boolean;
  changed: boolean;
  onSave: (value: number) => void;
  onReset: () => void;
  zeroMessage: string;
  jumpFrom: number | null;
  jumpBody: (value: number) => string;
}) {
  const [text, setText] = useState(initial == null ? "" : String(initial));
  const [error, setError] = useState<string | null>(null);
  const [jump, setJump] = useState<number | null>(null);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const save = () => {
    const parsed = parseMoney(text, { label: "price" });
    if ("error" in parsed || parsed.value == null) {
      setError("Write the price in rupees, like 450.");
      return;
    }
    setError(null);
    const value = parsed.value;
    if (value === 0) {
      confirmZero(zeroMessage, () => onSave(0));
      return;
    }
    if (isLargePriceJump(jumpFrom, value)) {
      setJump(value);
      return;
    }
    onSave(value);
  };
  return (
    <div className="grid min-w-0 grid-rows-[48px_26px] content-center gap-y-0.5 max-[760px]:grid-rows-[18px_48px_26px] max-[760px]:content-start">
      <span className="hidden text-[11px] font-semibold leading-[18px] text-muted max-[760px]:block">
        {label}
      </span>
      <span className="flex min-w-0 items-center gap-2.5 max-[900px]:gap-2 max-[360px]:gap-[7px]">
        <input
          type="text"
          inputMode="decimal"
          aria-label={label}
          value={text}
          disabled={!canManage || !ready}
          placeholder="—"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (canManage && ready) save();
            }
          }}
          className={cn(PRICE_INPUT_CLS, changed && "border-info bg-info-soft")}
        />
        <Button
          size="compact"
          disabled={!canManage || !ready || busy}
          onClick={save}
          aria-label={`Save ${label}`}
          className={SAVE_CLS}
        >
          <Check className="h-4 w-4 shrink-0" aria-hidden />
          Save
        </Button>
      </span>
      <span className="flex min-h-[26px] items-center">
        {error ? (
          <span role="alert" className="text-[12px] font-semibold text-danger">{error}</span>
        ) : different && canManage ? (
          <button
            type="button"
            disabled={!ready || busy}
            onClick={onReset}
            className="min-h-[26px] py-0.5 text-start text-[12px] font-bold text-brand underline disabled:opacity-50"
          >
            Use menu price
          </button>
        ) : null}
      </span>
      <ConfirmDialog
        open={jump != null}
        title="That is a big price change"
        body={jump != null ? jumpBody(jump) : ""}
        confirmLabel="Yes, use this price"
        onClose={() => setJump(null)}
        onConfirm={() => {
          const value = jump;
          setJump(null);
          if (value != null) onSave(value);
        }}
      />
      {zeroDialog}
    </div>
  );
}

function FoodRow({
  s,
  branch,
  totalBranches,
  canManage,
  ready,
  busy,
  changed,
  changedSizes,
  sizes,
  variantOverrides,
  act,
  onToggleSold,
  onSavePrice,
  onResetPrice,
}: {
  s: FoodState;
  branch: BranchLite;
  totalBranches: number;
  canManage: boolean;
  ready: boolean;
  busy: boolean;
  changed: boolean;
  changedSizes: ReadonlySet<string>;
  sizes: VariantDto[];
  variantOverrides: { variantId: string; productId: string; price: number }[];
  act: ActFn;
  onToggleSold: () => void;
  onSavePrice: (value: number) => void;
  onResetPrice: () => void;
}) {
  const { item, product } = s;
  const sharedOff = !item.productIsActive
    ? "Not selling anywhere"
    : !item.isAvailable
      ? "Not selling at any branch"
      : null;
  const effective = s.branchPrice ?? s.menuPrice;
  const paysHere =
    !s.sized && effective != null ? discountedPreview(effective, discountDraftOf(product)) : null;
  const activeSizes = sortByDisplayOrder(sizes.filter((v) => v.isActive));
  const stateKind: TagKind = s.isOff ? "off" : s.isDiff ? "diff" : "same";
  const stateWord = s.isOff ? "Not sold here" : s.isDiff ? "Different here" : "Same everywhere";
  return (
    <div
      data-food-row={item.id}
      className={cn(
        "relative border-t border-line/70 first:border-t-0",
        s.isOff ? "bg-danger-soft/40" : s.isDiff ? "bg-warning-soft/40" : "",
        changed && "bg-info-soft/60 shadow-[inset_0_0_0_2px_rgb(var(--color-info)/.45)]",
      )}
    >
      <div className={cn(ROW_GRID, "min-h-[96px] py-2 max-[760px]:min-h-0 max-[760px]:py-2.5")}>
        <div className="flex min-w-0 items-center gap-2.5 max-[760px]:col-span-full max-[760px]:pe-[66px]">
          {product?.imageUrl ? (
            <img
              src={resolveMediaUrl(product.imageUrl) ?? undefined}
              srcSet={mediaSrcSet(product.imageUrl)}
              sizes="88px"
              alt=""
              className="h-[42px] w-[42px] shrink-0 rounded-control object-cover max-[760px]:h-[38px] max-[760px]:w-[38px]"
              loading="lazy"
              decoding="async"
              width={42}
              height={42}
              referrerPolicy="no-referrer"
            />
          ) : (
            <span aria-hidden className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-control border border-brand/20 bg-brand-soft text-brand max-[760px]:h-[38px] max-[760px]:w-[38px]">
              <Soup className="h-[22px] w-[22px]" aria-hidden />
            </span>
          )}
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 break-words text-[15px] font-bold leading-snug text-ink">
              {item.productName} <DealBadge product={product} /> <DiscountBadge product={product} />
            </p>
            <p className="text-[13px] leading-snug text-muted">
              {s.sized ? (
                <span className="max-[360px]:hidden">Sizes below · </span>
              ) : product?.description ? (
                <span className="max-[360px]:hidden">{product.description} · </span>
              ) : null}
              Sold at {s.soldAt} of {totalBranches} branches
            </p>
            <p className="mt-0.5 flex min-h-[22px] flex-wrap items-center gap-1.5">
              <MiniTag kind={stateKind}>{stateWord}</MiniTag>
              {changed ? <MiniTag kind="new">Changed now</MiniTag> : null}
            </p>
            <DealComponentsLine product={product} />
            {paysHere != null && paysHere !== effective ? (
              <p className="text-[12.5px] text-muted">
                With the discount, customers pay {money(paysHere, item.currency)} here.
              </p>
            ) : null}
            {sharedOff ? (
              <p className="text-[12.5px] font-medium text-warning">
                {sharedOff} — change that on the shared menu.
              </p>
            ) : null}
          </div>
        </div>

        <div className="max-[760px]:mt-5">
          <div className="flex h-12 min-h-12 flex-col items-start justify-center rounded-control border border-line bg-warm/50 px-3 max-[900px]:px-2.5 max-[760px]:px-2.5 max-[360px]:px-2">
            <span className="hidden text-[11px] font-semibold leading-tight text-muted max-[760px]:block">
              Menu price · all
            </span>
            <span className="whitespace-nowrap text-[15px] font-bold text-ink max-[900px]:text-[14.5px]">
              {s.sized
                ? `from ${money(item.variantFromPrice ?? activeSizes[0]?.price, item.currency)}`
                : s.menuPrice != null
                  ? money(s.menuPrice, item.currency)
                  : "No price yet"}
            </span>
          </div>
          <div aria-hidden className="min-h-[26px] max-[760px]:min-h-0" />
        </div>

        {s.sized ? (
          <div className="grid min-w-0 grid-rows-[48px_26px] content-center max-[760px]:grid-rows-[18px_48px_26px] max-[760px]:content-start">
            <span className="hidden text-[11px] font-semibold leading-[18px] text-muted max-[760px]:block">
              Price at {branch.name}
            </span>
            <span className="flex h-12 items-center text-sm">
              <span>
                <b className="text-ink">Size prices</b>
                <span className="block text-[12.5px] text-muted">Open sizes below</span>
              </span>
            </span>
            <span className="flex min-h-[26px] items-center">
              {s.branchPrice != null && canManage ? (
                <button
                  type="button"
                  disabled={!ready || busy}
                  onClick={onResetPrice}
                  className="min-h-[26px] py-0.5 text-start text-[12px] font-bold text-brand underline disabled:opacity-50"
                  title={`An old single branch price (${money(s.branchPrice, item.currency)}) is saved but does not change size prices`}
                >
                  Remove old single price
                </button>
              ) : null}
            </span>
          </div>
        ) : (
          <PriceCell
            key={`${branch.id}-${item.id}-${s.branchPrice ?? "menu"}`}
            label={`Price of ${item.productName} at ${branch.name} (${currencyLabel(item.currency)})`}
            initial={effective}
            canManage={canManage}
            ready={ready}
            busy={busy}
            different={s.priceDiff}
            changed={changed}
            onSave={onSavePrice}
            onReset={onResetPrice}
            zeroMessage={`${item.productName} will be free at ${branch.name}. Is that right?`}
            jumpFrom={s.menuPrice}
            jumpBody={(value) =>
              `${item.productName} is ${s.menuPrice != null ? money(s.menuPrice, item.currency) : "the menu price"} at other branches. At ${branch.name} it will be ${money(value, item.currency)}, and customers there will see it now. Is that right?`
            }
          />
        )}

        <div className="max-[760px]:absolute max-[760px]:end-2 max-[760px]:top-[7px] max-[760px]:w-[58px]">
          <SoldSwitch
            checked={s.soldHere && !sharedOff}
            word={sharedOff ? "Not selling" : s.soldHere ? "Sold here" : "Not sold"}
            label={`${item.productName} at ${branch.name}: ${s.soldHere && !sharedOff ? "sold here" : "not sold here"}. Tap to change.`}
            disabled={!canManage || !ready || busy || sharedOff !== null}
            onToggle={onToggleSold}
          />
        </div>
      </div>

      {s.sized ? (
        <div className="mx-3 mb-2.5 grid gap-1 rounded-control border border-dashed border-line bg-warm/40 px-2.5 py-1.5 max-[760px]:mx-2.5">
          {activeSizes.length === 0 ? (
            <p className="py-1 text-sm text-muted" role="status">Loading sizes…</p>
          ) : (
            activeSizes.map((size) => {
              const override = variantOverrides.find((o) => o.variantId === size.id);
              const sizeChanged = changedSizes.has(size.id);
              return (
                <div
                  key={`${branch.id}-${size.id}-${override?.price ?? "menu"}`}
                  className={cn(ROW_GRID, "min-h-[52px] px-0 py-1 max-[760px]:grid-cols-[minmax(0,1fr)_104px] max-[360px]:grid-cols-[minmax(0,1fr)_96px]")}
                >
                  <div className="min-w-0">
                    <p className="break-words text-sm font-bold text-ink">{size.name} size</p>
                    <p className="mt-0.5 flex flex-wrap gap-1.5">
                      {override ? (
                        <MiniTag kind="diff">Different</MiniTag>
                      ) : (
                        <MiniTag kind="same">Same</MiniTag>
                      )}
                      {sizeChanged ? <MiniTag kind="new">Changed now</MiniTag> : null}
                    </p>
                  </div>
                  <div className="flex h-12 min-h-12 items-center rounded-control border border-line bg-surface px-3 max-[900px]:px-2.5">
                    <span className="whitespace-nowrap text-[15px] font-bold text-ink">
                      {money(size.price, item.currency)}
                    </span>
                  </div>
                  <div className="max-[760px]:col-span-full">
                    <PriceCell
                      label={`${item.productName} ${size.name} price at ${branch.name} (${currencyLabel(item.currency)})`}
                      initial={override?.price ?? size.price}
                      canManage={canManage}
                      ready={ready}
                      busy={busy}
                      different={!!override && override.price !== size.price}
                      changed={sizeChanged}
                      zeroMessage={`${item.productName} ${size.name} will be free at ${branch.name}. Is that right?`}
                      jumpFrom={size.price}
                      jumpBody={(value) =>
                        `${item.productName} ${size.name} is ${money(size.price, item.currency)} at other branches. At ${branch.name} it will be ${money(value, item.currency)}, and customers there will see it now. Is that right?`
                      }
                      onSave={(value) => {
                        const prev = override?.price ?? null;
                        void act(
                          () =>
                            value === size.price
                              ? override
                                ? catalogApi.clearBranchVariantPrice(branch.id, size.id)
                                : Promise.resolve()
                              : catalogApi.setBranchVariantPrice(branch.id, size.id, value),
                          `${item.productName} ${size.name} at ${branch.name} is now ${money(value, item.currency)}.`,
                          { kind: "products", productIds: [item.productId] },
                          {
                            write: async () => {
                              if (prev == null) await catalogApi.clearBranchVariantPrice(branch.id, size.id);
                              else await catalogApi.setBranchVariantPrice(branch.id, size.id, prev);
                            },
                            ok: `${item.productName} ${size.name} at ${branch.name} is back how it was.`,
                          },
                          { items: [item.id], sizes: [size.id] },
                          {
                            label: `${item.productName} ${size.name} price`,
                            apply: async (branchId) => {
                              if (value === size.price) await catalogApi.clearBranchVariantPrice(branchId, size.id);
                              else await catalogApi.setBranchVariantPrice(branchId, size.id, value);
                              return undefined;
                            },
                          },
                        );
                      }}
                      onReset={() => {
                        const prev = override?.price ?? null;
                        void act(
                          () => catalogApi.clearBranchVariantPrice(branch.id, size.id),
                          `${item.productName} ${size.name} at ${branch.name} is back to the menu size price (${money(size.price, item.currency)}).`,
                          { kind: "products", productIds: [item.productId] },
                          {
                            write: async () => {
                              if (prev != null) await catalogApi.setBranchVariantPrice(branch.id, size.id, prev);
                            },
                            ok: `${item.productName} ${size.name} at ${branch.name} is back how it was.`,
                          },
                          { items: [item.id], sizes: [size.id] },
                        );
                      }}
                    />
                  </div>
                  <span aria-hidden className="max-[760px]:hidden" />
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

function ExtraChoices({
  branch,
  groups,
  groupsLoading,
  groupsError,
  onRetryGroups,
  choiceOverrides,
  choiceReady,
  choiceError,
  onRetryChoices,
  search,
  filter,
  canManage,
  busy,
  changedChoices,
  diffCount,
  act,
}: {
  branch: BranchLite;
  groups: ModifierGroupDto[];
  groupsLoading: boolean;
  groupsError: boolean;
  onRetryGroups: () => void;
  choiceOverrides: BranchModifierOverrideDto[];
  choiceReady: boolean;
  choiceError: boolean;
  onRetryChoices: () => void;
  search: string;
  filter: FilterKind;
  canManage: boolean;
  busy: boolean;
  changedChoices: ReadonlySet<string>;
  diffCount: number;
  act: ActFn;
}) {
  const [open, setOpen] = useState(false);
  const shownGroups = sortByDisplayOrder(groups)
    .map((g) => ({
      group: g,
      choices: sortByDisplayOrder(g.modifiers).filter((c) => {
        if (filter === "off") return false;
        if (filter === "diff" && !choiceOverrides.some((o) => o.modifierId === c.id)) return false;
        return !search || c.name.toLowerCase().includes(search) || g.name.toLowerCase().includes(search);
      }),
    }))
    .filter(({ choices }) => choices.length > 0);
  const label = (value: number) => (value > 0 ? `+${money(value)}` : "free");
  return (
    <details
      className="mt-3"
      open={open || !!search || filter === "diff"}
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary className="flex min-h-touch cursor-pointer list-none items-center gap-2 rounded-control px-1 text-[16px] font-extrabold text-ink [&::-webkit-details-marker]:hidden">
        <GroupIcon />
        <span>
          Extra choices prices at {branch.name}
          {diffCount ? ` · ${diffCount} different` : ""}
        </span>
      </summary>
      <p className="mb-2 mt-1 text-sm text-muted">
        Same rule: menu price everywhere, change only this branch.
      </p>
      {groupsError ? (
        <div className="mb-2">
          <ErrorState message="Extra choices could not be loaded." onRetry={onRetryGroups} />
        </div>
      ) : null}
      {choiceError ? (
        <div className="mb-2">
          <ErrorState
            message={`${branch.name} extra-choice prices could not be loaded. Nothing can be changed until they load.`}
            onRetry={onRetryChoices}
          />
        </div>
      ) : null}
      {groupsLoading ? <p className="text-sm text-muted" role="status">Loading extra choices…</p> : null}
      {groups.length === 0 && !groupsError && !groupsLoading ? (
        <p className="text-sm text-muted">
          No extra choices yet. Make them on the{" "}
          <Link to="/app/menu/addons" className="font-semibold text-brand underline">Extra choices</Link> screen.
        </p>
      ) : null}
      {shownGroups.map(({ group, choices }) => (
        <section
          key={group.id}
          aria-label={`${group.name} extra choices at ${branch.name}`}
          className="mb-3 overflow-hidden rounded-card border border-line bg-surface"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-brand/20 bg-[#DFECE3] px-3 py-2 dark:bg-brand-soft">
            <GroupIcon />
            <h3 className="text-[17px] font-extrabold leading-snug text-brand-deep">{group.name}</h3>
            <span className="whitespace-nowrap rounded border border-brand/30 bg-surface px-2 py-0.5 text-[12px] font-bold text-brand-deep">
              {choices.length} {choices.length === 1 ? "choice" : "choices"}
            </span>
            {!group.isActive ? <span className="text-[13px] font-semibold text-muted">(off)</span> : null}
            {(group.assignedProducts ?? []).length > 0 ? (
              <span className="text-[13px] font-semibold text-muted">
                Used by: {(group.assignedProducts ?? []).map((x) => x.productName).join(", ")}
              </span>
            ) : null}
          </div>
          {choices.map((choice) => {
            const override = choiceOverrides.find((o) => o.modifierId === choice.id);
            const effective = branchChoicePrice(choice.priceDelta, override);
            const changed = changedChoices.has(choice.id);
            const affected = (group.assignedProducts ?? []).map((x) => x.productId);
            const scope: PublishScope =
              affected.length > 0
                ? { kind: "products", productIds: affected }
                : { kind: "none", note: "No food uses this group yet, so customers do not see a change." };
            const saveChoice = (value: number) => {
              void act(
                () =>
                  value === choice.priceDelta
                    ? override
                      ? catalogApi.clearBranchModifierPrice(branch.id, choice.id)
                      : Promise.resolve()
                    : catalogApi.setBranchModifierPrice(branch.id, choice.id, value),
                `${choice.name} at ${branch.name} now adds ${label(value)}.`,
                scope,
                {
                  write: async () => {
                    if (override) await catalogApi.setBranchModifierPrice(branch.id, choice.id, override.priceDelta);
                    else await catalogApi.clearBranchModifierPrice(branch.id, choice.id);
                  },
                  ok: `${choice.name} at ${branch.name} is back how it was.`,
                },
                { choices: [choice.id] },
                {
                  label: `${choice.name} extra price`,
                  apply: async (branchId) => {
                    if (value === choice.priceDelta) await catalogApi.clearBranchModifierPrice(branchId, choice.id);
                    else await catalogApi.setBranchModifierPrice(branchId, choice.id, value);
                    return undefined;
                  },
                },
              );
            };
            return (
              <div
                key={`${branch.id}-${choice.id}`}
                className={cn(
                  "relative border-t border-line/70 first:border-t-0",
                  override ? "bg-warning-soft/40" : "",
                  changed && "bg-info-soft/60 shadow-[inset_0_0_0_2px_rgb(var(--color-info)/.45)]",
                  !choice.isActive && "opacity-75",
                )}
              >
                <div className={cn(ROW_GRID, "min-h-[96px] py-2 max-[760px]:min-h-0 max-[760px]:py-2.5")}>
                  <div className="flex min-w-0 items-center gap-2.5 max-[760px]:col-span-full max-[760px]:pe-[66px]">
                    <span aria-hidden className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-control border border-brand/20 bg-brand-soft text-brand max-[760px]:h-[38px] max-[760px]:w-[38px]">
                      <Soup className="h-[22px] w-[22px]" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="break-words text-[15px] font-bold leading-snug text-ink">
                        {choice.name}
                        {!choice.isActive ? <span className="ms-1.5 text-[12px] font-bold text-muted">Off</span> : null}
                      </p>
                      <p className="text-[13px] leading-snug text-muted">{group.name}</p>
                      <p className="mt-0.5 flex min-h-[22px] flex-wrap items-center gap-1.5">
                        {override ? <MiniTag kind="diff">Different here</MiniTag> : <MiniTag kind="same">Same everywhere</MiniTag>}
                        {changed ? <MiniTag kind="new">Changed now</MiniTag> : null}
                      </p>
                    </div>
                  </div>
                  <div className="max-[760px]:mt-5">
                    <div className="flex h-12 min-h-12 flex-col items-start justify-center rounded-control border border-line bg-warm/50 px-3 max-[900px]:px-2.5">
                      <span className="hidden text-[11px] font-semibold leading-tight text-muted max-[760px]:block">
                        Menu price · all
                      </span>
                      <span className="whitespace-nowrap text-[15px] font-bold text-ink">{label(choice.priceDelta)}</span>
                    </div>
                    <div aria-hidden className="min-h-[26px] max-[760px]:min-h-0" />
                  </div>
                  <PriceCell
                    key={`${branch.id}-${choice.id}-${override?.priceDelta ?? "menu"}`}
                    label={`Extra price for ${choice.name} at ${branch.name} (${currencyLabel()})`}
                    initial={effective}
                    canManage={canManage}
                    ready={choiceReady}
                    busy={busy}
                    different={!!override && override.priceDelta !== choice.priceDelta}
                    changed={changed}
                    onSave={saveChoice}
                    onReset={() => {
                      void act(
                        () => catalogApi.clearBranchModifierPrice(branch.id, choice.id),
                        `${choice.name} at ${branch.name} is back to the menu extra price.`,
                        scope,
                        {
                          write: async () => {
                            if (override) await catalogApi.setBranchModifierPrice(branch.id, choice.id, override.priceDelta);
                          },
                          ok: `${choice.name} at ${branch.name} is back how it was.`,
                        },
                        { choices: [choice.id] },
                      );
                    }}
                    zeroMessage={`${choice.name} will be free at ${branch.name}. Is that right?`}
                    jumpFrom={choice.priceDelta}
                    jumpBody={(value) =>
                      `${choice.name} adds ${label(choice.priceDelta)} at other branches. At ${branch.name} it will add ${label(value)}, and customers there will see it now. Is that right?`
                    }
                  />
                  <div className="grid justify-items-center max-[760px]:absolute max-[760px]:end-2 max-[760px]:top-[7px] max-[760px]:w-[58px]">
                    <span className="text-center text-[11px] font-extrabold leading-tight text-muted">
                      With<br />food
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      ))}
      {search && groups.length > 0 && shownGroups.length === 0 ? (
        <p className="text-sm text-muted">No choice with that name.</p>
      ) : null}
    </details>
  );
}

function CompareView({
  branch,
  accessibleBranches,
  groupList,
  foodState,
  sizeCountsExact,
  onPick,
}: {
  branch: BranchLite;
  accessibleBranches: BranchLite[];
  groupList: { id: string | null; name: string; shown: FoodState[] }[];
  foodState: (item: MenuItemDto, branchId: string) => FoodState;
  sizeCountsExact: boolean;
  onPick: (itemId: string, foodName: string) => void;
}) {
  const others = accessibleBranches.filter((b) => b.id !== branch.id);
  return (
    <div className="mt-3">
      <p className="mb-2 text-sm text-muted">
        <b className="text-ink">Compare only.</b> This branch vs menu price, plus a count for all
        other branches — no {accessibleBranches.length} columns. Tap the price to change this
        branch; pick another branch above to compare it.
        {!sizeCountsExact
          ? " Size-only differences at other branches are not counted here — pick that branch to see them."
          : ""}
      </p>
      <div className="overflow-x-auto rounded-card border border-line bg-surface">
        <table className="w-full min-w-[560px] border-collapse text-sm max-[760px]:min-w-[480px]">
          <caption className="sr-only">
            {branch.name} prices compared with the menu price and other branches
          </caption>
          <thead>
            <tr className="border-b border-line bg-[#DFECE3] text-start dark:bg-brand-soft">
              <th scope="col" className="px-3 py-2.5 font-extrabold text-brand-deep">Food</th>
              <th scope="col" className="px-3 py-2.5 font-extrabold text-brand-deep">Menu price</th>
              <th scope="col" className="px-3 py-2.5 font-extrabold text-brand-deep">{branch.name} (changing)</th>
              <th scope="col" className="px-3 py-2.5 font-extrabold text-brand-deep">
                Other {others.length} {others.length === 1 ? "branch" : "branches"}
              </th>
            </tr>
          </thead>
          <tbody>
            {groupList
              .filter((g) => g.shown.length > 0)
              .map((g) => (
                <Fragment key={`g-${g.id ?? "other"}`}>
                  <tr className="border-t border-line bg-[#DFECE3] dark:bg-brand-soft">
                    <th scope="colgroup" colSpan={4} className="px-3 py-2 text-start">
                      <span className="flex items-center gap-2 text-[15px] font-extrabold text-brand-deep">
                        <GroupIcon />
                        {g.name}
                        <span className="whitespace-nowrap rounded border border-brand/30 bg-surface px-2 py-0.5 text-[12px] font-bold">
                          {g.shown.length} {g.shown.length === 1 ? "food" : "foods"}
                        </span>
                      </span>
                    </th>
                  </tr>
                  {g.shown.map((s) => {
                    const otherDiff = others.filter((b) => foodState(s.item, b.id).isDiff).length;
                    const otherOff = others.filter((b) => foodState(s.item, b.id).isOff).length;
                    const cellWord = s.isOff
                      ? "⊘ Not sold"
                      : s.sized
                        ? "Sizes"
                        : money(s.branchPrice ?? s.menuPrice, s.item.currency);
                    const cellState = s.isOff
                      ? "⊘ not sold here"
                      : s.isDiff
                        ? "◆ different"
                        : "✓ same";
                    return (
                      <tr key={s.item.id} className="border-t border-line/70">
                        <th scope="row" className="px-3 py-2 text-start font-bold text-ink">
                          {s.item.productName}
                        </th>
                        <td className="px-3 py-2 text-muted">
                          {s.sized
                            ? `from ${money(s.item.variantFromPrice, s.item.currency)}`
                            : s.menuPrice != null
                              ? money(s.menuPrice, s.item.currency)
                              : "No price yet"}
                        </td>
                        <td
                          className={cn(
                            "px-1.5 py-1",
                            s.isOff ? "bg-danger-soft/60" : s.isDiff ? "bg-warning-soft/70" : "bg-brand-soft/50",
                          )}
                        >
                          <button
                            type="button"
                            aria-label={`${s.item.productName} at ${branch.name}: ${cellWord}. Change it`}
                            onClick={() => onPick(s.item.id, s.item.productName)}
                            className="min-h-touch w-full rounded-control px-2 py-1 text-start font-bold text-brand-deep lg:min-h-10"
                          >
                            {cellWord}
                            <span
                              className={cn(
                                "block text-[11.5px] font-bold",
                                s.isOff ? "text-danger" : s.isDiff ? "text-warning" : "text-brand-deep",
                              )}
                            >
                              {cellState}
                            </span>
                          </button>
                        </td>
                        <td className="px-3 py-2 font-semibold text-muted">
                          {otherDiff || otherOff
                            ? `${otherDiff ? `◆ different at ${otherDiff}` : ""}${otherDiff && otherOff ? " · " : ""}${otherOff ? `⊘ not sold at ${otherOff}` : ""}`
                            : "✓ same at all"}
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}


/**
 * Last change strip + Who changed prices (useful tools, owner
 * 2027-01-02): after a save, what changed with Undo and Apply to
 * more branches (tick branches → preview → apply; manager sees
 * assigned branches only because accessibleBranches is already
 * scoped). Who changed reads the structured activity projection —
 * loading/failed/empty are honest, never invented names.
 */
function LastChangeStrip({
  lastChange,
  branch,
  accessibleBranches,
  menuId,
  busy,
  act,
  onUndoLast,
  clearLastChange,
}: {
  lastChange: LastChange | null;
  branch: BranchLite;
  accessibleBranches: BranchLite[];
  menuId: string | null;
  busy: boolean;
  act: ActFn;
  onUndoLast: (() => void) | null;
  clearLastChange: () => void;
}) {
  const [applyOpen, setApplyOpen] = useState(false);
  const [whoOpen, setWhoOpen] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const targets = accessibleBranches.filter(
    (b) => b.id !== branch.id && !(lastChange?.replay?.excludeBranchIds ?? []).includes(b.id),
  );
  const activity = useQuery({
    queryKey: ["catalog", "activity", "prices"],
    queryFn: () => catalogApi.activityList({ kind: "prices" }),
    enabled: whoOpen,
    retry: false,
  });

  const applyToMore = async () => {
    if (!lastChange?.replay || !menuId || picked.size === 0) return;
    const replay = lastChange.replay;
    const chosen = targets.filter((b) => picked.has(b.id));
    setApplying(true);
    try {
      const undos: (() => Promise<void>)[] = [];
      await act(
        async () => {
          for (const b of chosen) {
            const undo = await replay.apply(b.id);
            if (undo) undos.push(undo);
          }
        },
        `Applied to ${chosen.map((b) => b.name).join(", ")} too.`,
        { kind: "menu", menuId },
        {
          write: async () => {
            for (const undo of [...undos].reverse()) await undo();
          },
          ok: "Applied change undone at those branches.",
        },
      );
      setApplyOpen(false);
      setPicked(new Set());
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-card border border-info/40 bg-info-soft/50 px-3 py-2 text-[13px]">
      {lastChange ? (
        <>
          <span className="min-w-0">
            <b>Last change:</b> {lastChange.label}
          </span>
          {onUndoLast ? (
            <button
              type="button"
              aria-label="Undo last change"
              disabled={busy}
              onClick={onUndoLast}
              className="inline-flex min-h-touch items-center gap-1 font-bold text-brand underline lg:min-h-control"
            >
              <RotateCcw className="h-4 w-4" aria-hidden /> Undo
            </button>
          ) : null}
          {lastChange.replay && targets.length > 0 ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setApplyOpen(true)}
              className="inline-flex min-h-touch items-center gap-1 font-bold text-brand underline lg:min-h-control"
            >
              <Copy className="h-4 w-4" aria-hidden /> Apply to more branches
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss last change"
            onClick={clearLastChange}
            className="inline-flex min-h-touch items-center text-muted lg:min-h-control"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </>
      ) : (
        <span className="text-muted">Price changes you make here go live straight away.</span>
      )}
      <button
        type="button"
        onClick={() => setWhoOpen(true)}
        className="ms-auto inline-flex min-h-touch items-center gap-1 font-bold text-brand underline lg:min-h-control"
      >
        <History className="h-4 w-4" aria-hidden /> Who changed prices?
      </button>

      <Dialog
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        title="Apply to more branches"
        mobileSheet
        footer={
          <div className="flex gap-2">
            <Button variant="outline" size="lg" className="min-h-touch flex-1" onClick={() => setApplyOpen(false)}>
              Cancel
            </Button>
            <Button
              size="lg"
              className="min-h-touch flex-1"
              disabled={applying || picked.size === 0}
              onClick={() => void applyToMore()}
            >
              {applying ? "Applying…" : `Apply to ${picked.size} branch${picked.size === 1 ? "" : "es"}`}
            </Button>
          </div>
        }
      >
        <p className="text-sm">
          Same change at the branches you tick. Customers there see it now. Other prices at
          those branches stay as they are.
        </p>
        {lastChange ? (
          <p className="mt-2 rounded-control border border-dashed border-line bg-warm/40 px-3 py-2 text-sm">
            Preview: {lastChange.replay?.label ?? lastChange.label}
            {picked.size > 0
              ? ` → ${targets.filter((b) => picked.has(b.id)).map((b) => b.name).join(", ")}`
              : ""}
          </p>
        ) : null}
        <ul className="mt-2 divide-y divide-line">
          {targets.map((b) => (
            <li key={b.id}>
              <label className="flex min-h-touch cursor-pointer items-center gap-2.5 py-1 text-sm font-medium">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-[rgb(var(--color-brand))]"
                  checked={picked.has(b.id)}
                  onChange={(e) =>
                    setPicked((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.add(b.id);
                      else next.delete(b.id);
                      return next;
                    })
                  }
                />
                {b.name}
              </label>
            </li>
          ))}
        </ul>
      </Dialog>

      <Dialog
        open={whoOpen}
        onClose={() => setWhoOpen(false)}
        title="Who changed prices?"
        mobileSheet
        footer={
          <Button variant="outline" size="lg" className="min-h-touch w-full" onClick={() => setWhoOpen(false)}>
            Close
          </Button>
        }
      >
        {activity.isLoading ? (
          <p className="text-sm text-muted" role="status">Checking recent price changes…</p>
        ) : activity.isError ? (
          <p className="text-sm" role="alert">
            Price changes could not be loaded.{" "}
            <button type="button" className="font-semibold text-brand underline" onClick={() => void activity.refetch()}>
              Try again
            </button>
          </p>
        ) : (activity.data?.items ?? []).length === 0 ? (
          <p className="text-sm text-muted">No price changes recorded yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {(activity.data?.items ?? []).map((item) => (
              <li key={item.id} className="py-2 text-sm">
                <span className="font-semibold">
                  {item.title ?? "Price change"}
                  {item.oldValue && item.newValue ? ` ${item.oldValue} → ${item.newValue}` : ""}
                  {item.branchName ? ` · ${item.branchName}` : ""}
                </span>
                <span className="block text-[13px] text-muted">
                  {item.isMine ? "You" : (item.actorName ?? "Someone")}
                  {item.actorRole ? ` · ${item.actorRole}` : ""} ·{" "}
                  {new Intl.DateTimeFormat("en-PK", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" }).format(new Date(item.occurredAtUtc))}
                  {item.isLive ? " · Customers see it now" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>
    </div>
  );
}

/**
 * Smart tools: preview → confirm → Undo. Nothing changes before
 * Apply; Escape / backdrop / Cancel close without changes. One
 * atomic batch call; Undo is Restore with the exact previous
 * snapshot the server returned, then republish via the runner.
 */
function SmartDialog({
  kind,
  menuId,
  branch,
  accessibleBranches,
  sections,
  states,
  foodState,
  sizesByProduct,
  variantOverridesByBranch,
  choiceDiffCount,
  busy,
  act,
  onClose,
}: {
  kind: SmartKind;
  menuId: string;
  branch: BranchLite;
  accessibleBranches: BranchLite[];
  sections: { id: string; name: string }[];
  states: FoodState[];
  foodState: (item: MenuItemDto, branchId: string) => FoodState;
  sizesByProduct: Map<string, VariantDto[]>;
  variantOverridesByBranch: Map<string, { variantId: string; productId: string; price: number }[]>;
  choiceDiffCount: number;
  busy: boolean;
  act: ActFn;
  onClose: () => void;
}) {
  const sources = accessibleBranches.filter((b) => b.id !== branch.id);
  const [sourceId, setSourceId] = useState(sources[0]?.id ?? "");
  const [bulkSectionId, setBulkSectionId] = useState("");
  const [bulkKind, setBulkKind] = useState<"pct" | "rs">("pct");
  const [bulkText, setBulkText] = useState("10");
  const [applying, setApplying] = useState(false);
  const source = sources.find((b) => b.id === sourceId) ?? sources[0];

  // Copy preview needs the source branch's size differences too —
  // one read for the picked source, not every branch.
  const sourceVariants = useQuery({
    queryKey: ["catalog", "branch-variant-overrides", source?.id],
    queryFn: () => catalogApi.listBranchVariantOverrides(source?.id as string),
    enabled: kind === "copy" && !!source?.id,
  });
  // Copy preview must include extra-choice-only differences too:
  // a source whose only differences are extra-choice prices still
  // changes the target, and a target's extra-choice differences are
  // replaced (review 2027-01-02).
  const sourceChoices = useQuery({
    queryKey: ["catalog", "branch-modifier-overrides", source?.id],
    queryFn: () => catalogApi.listBranchModifierOverrides(source?.id as string),
    enabled: kind === "copy" && !!source?.id,
  });
  const sourceChoiceCount = sourceChoices.data?.length ?? 0;

  const diffFoodsAt = (branchId: string) =>
    states
      .map((s) => foodState(s.item, branchId))
      .filter((s) => s.isDiff || s.isOff);
  const targetDiffs = diffFoodsAt(branch.id);
  const sourceDiffs = source
    ? states
        .map((s) => {
          const st = foodState(s.item, source.id);
          const sizeDiff =
            st.sized &&
            ((sourceVariants.data ?? []).some((o) => o.productId === s.item.productId) || st.sizeDiff);
          return { ...st, sizeDiff, isDiff: st.priceDiff || sizeDiff };
        })
        .filter((s) => s.isDiff || s.isOff)
    : [];

  const bulkValue = Number(bulkText);
  const bulkValid =
    bulkText.trim() !== "" &&
    Number.isFinite(bulkValue) &&
    bulkValue !== 0 &&
    (bulkKind === "rs" || bulkValue > -100);
  const adjust = (old: number) =>
    Math.max(0, Math.round((bulkKind === "pct" ? old * (1 + bulkValue / 100) : old + bulkValue) / 10) * 10);
  const bulkScope = states.filter(
    (s) => !bulkSectionId || (s.item.sectionId ?? null) === bulkSectionId,
  );
  const bulkRows = bulkScope
    .map((s) => {
      if (s.sized) {
        const sizes = (sizesByProduct.get(s.item.productId) ?? []).filter((v) => v.isActive);
        const overrides = variantOverridesByBranch.get(branch.id) ?? [];
        const legs = sizes.map((v) => overrides.find((o) => o.variantId === v.id)?.price ?? v.price);
        const oldFrom = legs.length ? Math.min(...legs) : s.item.variantFromPrice;
        const changed = legs.length
          ? legs.some((leg) => adjust(leg) !== leg)
          : oldFrom != null && adjust(oldFrom) !== oldFrom;
        return {
          s,
          changed,
          line:
            oldFrom != null
              ? `${s.item.productName}: sizes from ${money(oldFrom, s.item.currency)} → ${money(adjust(oldFrom), s.item.currency)}`
              : `${s.item.productName}: size prices`,
        };
      }
      const old = s.branchPrice ?? s.menuPrice;
      if (old == null) return { s, changed: false, line: `${s.item.productName}: no price yet` };
      const next = adjust(old);
      return {
        s,
        changed: next !== old,
        line: `${s.item.productName}: ${money(old, s.item.currency)} → ${money(next, s.item.currency)}${next === s.menuPrice ? " (back to menu price)" : ""}`,
      };
    })
    .filter((r) => r.changed);
  const bulkChangedCount = bulkRows.length;

  const previewList = (lines: string[], empty: string) => (
    <div className="my-2.5 rounded-control border border-dashed border-line bg-warm/40 px-3 py-2.5 text-sm">
      {lines.length ? (
        <ul className="list-disc space-y-0.5 ps-5">
          {lines.slice(0, 5).map((line) => (
            <li key={line}>{line}</li>
          ))}
          {lines.length > 5 ? <li>+{lines.length - 5} more</li> : null}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
    </div>
  );

  // Changed-now marks for smart tools come from the batch answer:
  // wrap act so the mark set is read after the write resolves.
  // ONE idempotency key per confirmed intent, reused on every
  // retry of that same intent (sheet retry, runner Try again,
  // apply-to-more re-run) — never a fresh key per attempt, so a
  // lost response can never double-apply (review 2027-01-02).
  // A different intent (changed amount/source/target) is a
  // different key; Undo and each replay branch are their own
  // intents with their own stable keys.
  const intentKeys = useRef(new Map<string, string>());
  const keyFor = (intent: string): string => {
    let key = intentKeys.current.get(intent);
    if (!key) {
      key = idempotencyKey();
      intentKeys.current.set(intent, key);
    }
    return key;
  };

  const applySmart = async (
    body: Omit<Parameters<typeof catalogApi.branchDifferencesBatch>[1], "idempotencyKey">,
    ok: string,
    undoOk: string,
  ) => {
    const intent = JSON.stringify(body);
    let result: BranchDifferencesBatchResult | null = null;
    setApplying(true);
    try {
      await act(
        async () => {
          result = await catalogApi.branchDifferencesBatch(menuId, {
            ...body,
            idempotencyKey: keyFor(`apply:${intent}`),
          });
          return result;
        },
        ok,
        { kind: "menu", menuId },
        {
          write: async () => {
            if (!result) return;
            await catalogApi.branchDifferencesBatch(menuId, {
              targetBranchId: branch.id,
              operation: 3,
              restore: result.previous,
              idempotencyKey: keyFor(`undo:${intent}`),
            });
          },
          ok: undoOk,
        },
        {
          get items() {
            return result?.changedMenuItemIds ?? [];
          },
          get sizes() {
            return [
              ...(result?.previous.variants.map((v) => v.variantId) ?? []),
              ...(result?.current.variants.map((v) => v.variantId) ?? []),
            ];
          },
          get choices() {
            return [
              ...(result?.previous.modifiers.map((m) => m.modifierId) ?? []),
              ...(result?.current.modifiers.map((m) => m.modifierId) ?? []),
            ];
          },
        } as Marks,
        {
          label: ok,
          // Copy replay never targets its own source branch.
          excludeBranchIds:
            body.operation === 0 && body.sourceBranchId ? [body.sourceBranchId] : undefined,
          apply: async (branchId) => {
            const r = await catalogApi.branchDifferencesBatch(menuId, {
              ...body,
              targetBranchId: branchId,
              idempotencyKey: keyFor(`replay:${intent}:${branchId}`),
            });
            return async () => {
              await catalogApi.branchDifferencesBatch(menuId, {
                targetBranchId: branchId,
                operation: 3,
                restore: r.previous,
                idempotencyKey: keyFor(`replay-undo:${intent}:${branchId}`),
              });
            };
          },
        },
      );
      if (result) onClose();
    } finally {
      setApplying(false);
    }
  };

  const title =
    kind === "copy"
      ? "Copy differences"
      : kind === "bulk"
        ? "Bulk price change"
        : `Reset ${branch.name}`;
  const applyLabel =
    kind === "copy"
      ? `Copy to ${branch.name}`
      : kind === "bulk"
        ? `Apply to ${branch.name}`
        : `Reset ${branch.name}`;
  const canApply =
    !busy &&
    !applying &&
    (kind === "copy"
      ? !!source &&
        !sourceVariants.isLoading &&
        !sourceChoices.isLoading &&
        (sourceDiffs.length > 0 ||
          targetDiffs.length > 0 ||
          sourceChoiceCount > 0 ||
          choiceDiffCount > 0)
      : kind === "bulk"
        ? bulkValid && bulkChangedCount > 0
        : targetDiffs.length > 0 || choiceDiffCount > 0);

  const onApply = () => {
    if (kind === "copy" && source) {
      void applySmart(
        { targetBranchId: branch.id, operation: 0, sourceBranchId: source.id },
        `Copied differences from ${source.name} to ${branch.name}.`,
        `${branch.name} is back how it was before the copy.`,
      );
    } else if (kind === "bulk") {
      void applySmart(
        {
          targetBranchId: branch.id,
          operation: 1,
          sectionId: bulkSectionId || null,
          bulkKind: bulkKind === "pct" ? 0 : 1,
          bulkValue,
        },
        `Bulk change done at ${branch.name}: ${bulkChangedCount} ${bulkChangedCount === 1 ? "food" : "foods"} changed.`,
        `${branch.name} prices are back how they were before the bulk change.`,
      );
    } else {
      void applySmart(
        { targetBranchId: branch.id, operation: 2 },
        `${branch.name} reset: menu prices everywhere, all foods sold here.`,
        `${branch.name} differences are back how they were.`,
      );
    }
  };

  return (
    <Dialog
      open
      onClose={applying ? () => {} : onClose}
      title={title}
      size="md"
      mobileSheet
      footer={
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" disabled={applying} onClick={onClose}>
            Cancel
          </Button>
          <Button className="flex-1" disabled={!canApply} onClick={onApply}>
            {applying ? "Please wait…" : applyLabel}
          </Button>
        </div>
      }
    >
      {kind === "copy" ? (
        <>
          <p className="text-sm text-muted">
            Copy price differences and not-sold foods from another branch to <b className="text-ink">{branch.name}</b>.
            Menu prices do not change. Extra-choice differences copy too.
          </p>
          <div className="mt-3">
            <SearchableSelect
              id="copy-source-branch"
              label="Copy from"
              listLabel="Copy from branch"
              value={source?.id ?? ""}
              onChange={setSourceId}
              placeholder="Pick branch"
              icon={MapPin}
              maxShown={30}
              moreNoun="branches"
              emptyText="No branch matches. Clear search."
              options={sources.map((b) => {
                const diffs = states
                  .map((s) => foodState(s.item, b.id))
                  .filter((s) => s.isDiff || s.isOff).length;
                return {
                  value: b.id,
                  label: b.name,
                  sub: `${diffs} ${diffs === 1 ? "difference" : "differences"}`,
                };
              })}
            />
          </div>
          <p className="mt-3 text-sm font-bold text-ink">
            Preview: {sourceDiffs.length} {sourceDiffs.length === 1 ? "food changes" : "foods change"} at {branch.name}
          </p>
          {previewList(
            [
              ...sourceDiffs.map(
                (s) =>
                  `${s.item.productName}: ${s.isOff ? "not sold" : s.sized ? "size prices" : money(s.branchPrice ?? s.menuPrice, s.item.currency)}`,
              ),
              ...(sourceChoiceCount > 0
                ? [
                    `Extra choices: ${sourceChoiceCount} different ${sourceChoiceCount === 1 ? "price copies" : "prices copy"} from ${source?.name ?? "the other branch"}`,
                  ]
                : []),
              ...(choiceDiffCount > 0
                ? [
                    sourceChoiceCount > 0
                      ? `Extra choices at ${branch.name} are replaced (${choiceDiffCount} different now)`
                      : `Extra choices: ${choiceDiffCount} different ${choiceDiffCount === 1 ? "price" : "prices"} at ${branch.name} go back to menu prices`,
                  ]
                : []),
            ],
            sourceChoices.isLoading ? "Checking extra-choice differences…" : "No differences to copy.",
          )}
          <p className="rounded-control border border-warning/50 bg-warning-soft px-3 py-2 text-sm font-semibold text-ink" role="note">
            This replaces differences at {branch.name}. Nothing changes until you tap {applyLabel}.
            Customers see it now after — you can Undo.
          </p>
        </>
      ) : kind === "bulk" ? (
        <>
          <p className="text-sm text-muted">
            Change prices at <b className="text-ink">{branch.name} only</b>. Other branches and
            menu prices stay the same. A result equal to the menu price removes the difference.
          </p>
          <div className="mt-3">
            <SearchableSelect
              id="bulk-group"
              label="Foods"
              listLabel="Foods for bulk change"
              value={bulkSectionId}
              onChange={setBulkSectionId}
              placeholder="All foods"
              options={[
                { value: "", label: "All foods" },
                ...sections.map((sec) => ({ value: sec.id, label: sec.name })),
              ]}
            />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div>
              <span className="mb-1 block text-label font-semibold text-ink" id="bulk-kind-label">
                Change by
              </span>
              <div role="group" aria-labelledby="bulk-kind-label" className="grid grid-cols-2 overflow-hidden rounded-control border border-strong/50">
                {(
                  [
                    { value: "pct" as const, label: "Percent %" },
                    { value: "rs" as const, label: "Rupees Rs" },
                  ]
                ).map(({ value, label }, i) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={bulkKind === value}
                    onClick={() => setBulkKind(value)}
                    className={cn(
                      "min-h-touch px-1 text-sm font-semibold lg:min-h-[42px]",
                      i > 0 && "border-s border-line",
                      bulkKind === value ? "bg-brand font-bold text-on-brand" : "bg-surface text-ink hover:bg-brand-soft",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="bulk-amount" className="mb-1 block text-label font-semibold text-ink">
                Amount (+ or −)
              </label>
              <Input
                id="bulk-amount"
                type="text"
                inputMode="decimal"
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                className="min-h-touch lg:min-h-[42px]"
              />
            </div>
          </div>
          <p className="mt-3 text-sm font-bold text-ink">
            Preview at {branch.name}:{" "}
            {bulkValid
              ? `${bulkValue > 0 ? "+" : ""}${bulkValue}${bulkKind === "pct" ? "%" : " Rs"} · ${bulkChangedCount} ${bulkChangedCount === 1 ? "food changes" : "foods change"}`
              : "write an amount, like 10 or -50"}
          </p>
          {previewList(
            bulkValid ? bulkRows.map((r) => r.line) : [],
            bulkValid ? "No price changes with this amount." : "Preview shows after you write an amount.",
          )}
          <p className="rounded-control border border-warning/50 bg-warning-soft px-3 py-2 text-sm font-semibold text-ink" role="note">
            Prices round to the nearest Rs 10. Nothing changes until you tap {applyLabel}.
            Customers see it now after — you can Undo.
          </p>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">
            Remove all <b className="text-ink">{targetDiffs.length} differences</b> at {branch.name}?
            Every food uses the menu price and is sold here again. Extra-choice differences reset
            too. Other branches do not change.
          </p>
          <p className="mt-3 text-sm font-bold text-ink">Preview</p>
          {previewList(
            targetDiffs.map(
              (s) =>
                `${s.item.productName}: back to ${s.sized ? "menu size prices" : money(s.menuPrice, s.item.currency)}, sold here`,
            ),
            "Nothing to reset — this branch already uses menu prices everywhere.",
          )}
          <p className="rounded-control border border-warning/50 bg-warning-soft px-3 py-2 text-sm font-semibold text-ink" role="note">
            Nothing changes until you tap {applyLabel}. Customers see it now after — you can Undo.
          </p>
        </>
      )}
    </Dialog>
  );
}
