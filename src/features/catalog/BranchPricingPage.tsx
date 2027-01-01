import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { PERM } from "@/lib/permissions";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { ConfirmDialog, EmptyState, ErrorState, FilterBar, FilterField, InlineField, PageHeader, problemMessage, ListCard, Alert } from "@/components/shared";
import { currencyLabel, money } from "@/lib/format";
import { usePermissions } from "@/lib/auth/useSession";
import { storeApi, type BranchSummaryDto } from "@/features/store-admin/api";
import {
  catalogApi,
  type BranchModifierOverrideDto,
  type MenuDetail,
  type MenuItemDto,
  type ModifierDto,
  type ModifierGroupDto,
  type ProductDto,
} from "./api";
import {
  branchChoicePrice,
  branchStatusWord,
  builderHasVariants,
  builderPriceLeg,
  discountDraftOf,
  discountedPreview,
  isArchivedMenu,
  overrideDiffers,
  parseMoney,
  sortByDisplayOrder,
} from "./menuLogic";
import { PlanMenuNote, useMenuPlanBlocked } from "./PlanMenuNote";
import { BranchSizePriceRows } from "./BranchSizePrices";
import { AvailabilitySwitch, useZeroPriceConfirm } from "./catalogUi";
import { BranchChangeFeedback, isLargePriceJump, useBranchChange, writeBranchOverride } from "./branchMenu";
import { useBranch } from "@/lib/branch/BranchContext";
import { DealBadge, DealComponentsLine, DiscountBadge } from "./productForm";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";

/**
 * Branch prices (2026-12-16): one branch at a time, plain words. Every
 * food normally has one price everywhere; here the owner changes only
 * where this branch is different — a different price, not sold here, or
 * a different extra price for an add-on choice. "Use one price" puts a
 * food or choice back to normal.
 */
export default function BranchPricingPage() {
  // One authoritative home for branch differences (Phase 4 D5a/D5c):
  // sold-here + branch price (food, size and choice legs) live here.
  // Menu builder / food editor link here with ?branchId=&menuId=&q=
  // so the owner lands on the exact branch, menu and food.
  const [searchParams] = useSearchParams();
  const { canInBranch } = usePermissions();
  const branchCtx = useBranch();
  const planBlocked = useMenuPlanBlocked();
  const branches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const [selectedMenuId, setSelectedMenuId] = useState<string | null>(searchParams.get("menuId"));
  const menuId = selectedMenuId ?? defaultMenu.data?.id ?? null;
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
  // Only branches this person may access (owner 2027-01-01 roles):
  // a branch manager sees their own branch here, never another.
  const accessibleIds = new Set(branchCtx.branches.map((b) => b.branchId));
  const accessibleBranches = (branches.data ?? []).filter(
    (b) => branchCtx.isLoading || accessibleIds.size === 0 || accessibleIds.has(b.id),
  );
  const branch: BranchSummaryDto | undefined =
    accessibleBranches.find((b) => b.id === branchId) ?? accessibleBranches[0];
  const canManage = !!branch && canInBranch(PERM.catalogManage, branch.id) && !planBlocked;
  const shopBranchCount = (branches.data ?? []).length;
  const choiceOverrides = useQuery({
    queryKey: ["catalog", "branch-modifier-overrides", branch?.id],
    queryFn: () => catalogApi.listBranchModifierOverrides(branch?.id as string),
    enabled: !!branch?.id && shopBranchCount > 1,
  });
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [diffOnly, setDiffOnly] = useState(false);
  const branchChange = useBranchChange();
  const busy = branchChange.busy;

  const productById = useMemo(() => {
    const map = new Map<string, ProductDto>();
    for (const p of products.data ?? []) map.set(p.id, p);
    return map;
  }, [products.data]);

  const act: ActFn = (fn, ok, scope, undo) =>
    branchChange.apply({
      write: async () => { await fn(); },
      ok,
      scope,
      undoWrite: undo?.write,
      undoOk: undo?.ok,
    });

  if (branches.isLoading || menus.isLoading || defaultMenu.isLoading) return <SkeletonPage />;

  return (
    <div>
      <PageHeader
        title="Prices"
        subtitle="Price and sold here, per branch. One shared menu — change only where a branch is different. Changes here are only for the picked branch, and customers see it now."
        scope={branch ? `Editing branch: ${branch.name}` : "Editing branch: none found yet"}
      />
      <p className="mb-3 rounded-control bg-brand-soft/60 px-3 py-2 text-sm text-ink" role="note">
        Four different offs, by place: <span className="font-semibold">Selling</span> (customers can
        order) · <span className="font-semibold">Not selling</span> (off everywhere) ·{" "}
        <span className="font-semibold">Sold out today</span> (on the menu, cannot order, in Menu) ·{" "}
        <span className="font-semibold">Not sold at a branch</span> (hidden at that branch only, here).
      </p>
      <PlanMenuNote />
      <BranchChangeFeedback change={branchChange} />
      {branches.isError ? (
        <ErrorState
          message={`Your branches could not be loaded. ${problemMessage(branches.error)}`}
          onRetry={() => void branches.refetch()}
        />
      ) : null}
      {menus.isError || defaultMenu.isError ? (
        <div className="mb-4">
          <ErrorState
            message={`Your menus could not be loaded, so branch food prices cannot be shown. ${problemMessage(menus.error ?? defaultMenu.error)}`}
            onRetry={() => { void menus.refetch(); void defaultMenu.refetch(); }}
          />
        </div>
      ) : null}
      {products.isError ? (
        <div className="mb-4">
          <ErrorState
            message="Your foods list could not be loaded, so some prices may be missing below."
            onRetry={() => void products.refetch()}
          />
        </div>
      ) : null}

      {branches.data && shopBranchCount <= 1 ? (
        <EmptyState
          kind="waiting"
          title={shopBranchCount === 0 ? "No branches yet" : "You have one branch"}
          body="With one branch, every food has one price. Change prices in Menu."
          action={
            <Link to="/app/menu/builder" className={buttonClasses({ size: "compact" })}>
              Open Menu
            </Link>
          }
        />
      ) : null}

      {branches.data && shopBranchCount > 1 && branch ? (
        <>
          {!canManage && !planBlocked ? (
            <Alert tone="info" className="mb-2">
              You can look here. Changing needs menu permission.
            </Alert>
          ) : null}
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div>
              <p className="mb-1 text-sm font-medium" id="branchPickLabel">Which branch?</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="branchPickLabel">
                {accessibleBranches.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={branch.id === b.id}
                    onClick={() => setBranchId(b.id)}
                    className={`min-h-touch rounded-control border px-3 text-sm font-bold transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm ${
                      branch.id === b.id ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
                    }`}
                  >
                    {b.name}{branchStatusWord(b.status) ? ` (${branchStatusWord(b.status)})` : ""}
                  </button>
                ))}
              </div>
            </div>
            {(menus.data ?? []).filter((m) => !isArchivedMenu(m.status)).length > 1 ? (
              <div>
                <label htmlFor="branchMenuPick" className="mb-1 block text-sm font-medium">Which menu?</label>
                <Select
                  id="branchMenuPick"
                  value={menuId ?? ""}
                  onChange={(e) => setSelectedMenuId(e.target.value)}
                  className="max-w-60"
                >
                  {(menus.data ?? [])
                    .filter((m) => !isArchivedMenu(m.status))
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}{m.isDefault ? " (main menu)" : ""}
                      </option>
                    ))}
                </Select>
              </div>
            ) : null}
          </div>

          <FilterBar label="Find branch prices">
            <FilterField label="Find a food or choice" htmlFor="branchPricingSearch" className="relative min-w-0 flex-1 basis-52">
            <Search className="absolute start-3 top-9 h-5 w-5 text-muted" aria-hidden />
            <Input
              id="branchPricingSearch"
              placeholder="Find a food or choice…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="ps-10"
            />
            </FilterField>
          </FilterBar>

          {detail.isLoading || overrides.isLoading ? <SkeletonPage /> : null}
          {detail.isError ? (
            <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} />
          ) : null}
          {overrides.isError ? (
            <div className="mb-4">
              <ErrorState
                message={`${branch.name} prices could not be loaded. Nothing can be changed until they load.`}
                onRetry={() => void overrides.refetch()}
              />
            </div>
          ) : null}

          {detail.data && menuId && overrides.data ? (
            <PricesMatrix
              detail={detail.data}
              overrides={overrides.data}
              branches={accessibleBranches}
              productById={productById}
              search={search}
              diffOnly={diffOnly}
              onDiffOnly={setDiffOnly}
              onPick={(branchIdPick, foodName) => {
                setBranchId(branchIdPick);
                setSearch(foodName);
                document.getElementById("branch-foods-list")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
              }}
            />
          ) : null}

          {detail.data && menuId ? (
            <BranchFoods
              menuId={menuId}
              branch={branch}
              detail={detail.data}
              overrides={overrides.data ?? []}
              overridesReady={!overrides.isLoading && !overrides.isError}
              productById={productById}
              search={search}
              canManage={canManage}
              busy={busy}
              act={act}
            />
          ) : null}

          <BranchChoices
            branch={branch}
            groups={groups.data ?? []}
            groupsLoading={groups.isLoading}
            groupsError={groups.isError}
            onRetryGroups={() => void groups.refetch()}
            choiceOverrides={choiceOverrides.data ?? []}
            overridesReady={!choiceOverrides.isLoading && !choiceOverrides.isError}
            overridesError={choiceOverrides.isError}
            onRetryOverrides={() => void choiceOverrides.refetch()}
            search={search}
            canManage={canManage}
            busy={busy}
            act={act}
          />
        </>
      ) : null}
    </div>
  );
}

/** What may republish after an edit (explicit-publish, F-3). */
type PublishScope =
  | { kind: "menu"; menuId: string }
  | { kind: "products"; productIds: readonly string[] }
  | { kind: "none"; note: string };

type ActFn = (fn: () => Promise<unknown>, ok: string, scope: PublishScope, undo?: { write: () => Promise<void>; ok: string }) => Promise<void>;

function BranchFoods({
  menuId,
  branch,
  detail,
  overrides,
  overridesReady,
  productById,
  search,
  canManage,
  busy,
  act,
}: {
  menuId: string;
  branch: BranchSummaryDto;
  detail: MenuDetail;
  overrides: { id: string; menuItemId: string; branchId: string; price?: number | null; isAvailable: boolean; concurrencyStamp?: string | null }[];
  overridesReady: boolean;
  productById: Map<string, ProductDto>;
  search: string;
  canManage: boolean;
  busy: boolean;
  act: ActFn;
}) {
  const needle = search.trim().toLowerCase();
  // Q-09: sizes for sized foods on this menu, so each size can carry
  // its own price at this branch.
  const sizedProductIds = [
    ...new Set(
      detail.items
        .filter((i) => builderHasVariants(i, i.variantFromPrice))
        .map((i) => i.productId),
    ),
  ];
  const sizeDetails = useQueries({
    queries: sizedProductIds.map((productId) => ({
      queryKey: ["catalog", "product-detail", productId],
      queryFn: () => catalogApi.getProductDetail(productId),
    })),
  });
  const sizesByProduct = new Map(
    sizedProductIds.map((productId, i) => [
      productId,
      sizeDetails[i]?.data?.variants ?? [],
    ]),
  );
  const overrideOf = (itemId: string) =>
    overrides.find((o) => o.menuItemId === itemId && o.branchId === branch.id);
  const itemsOf = (sectionId: string | null) =>
    sortByDisplayOrder(detail.items.filter((i) => (i.sectionId ?? null) === sectionId)).filter(
      (i) => !needle || i.productName.toLowerCase().includes(needle),
    );
  const menuShowsHere = detail.branchIds.length === 0 || detail.branchIds.includes(branch.id);

  const setOverride = (item: MenuItemDto, price: number | null, isAvailable: boolean, ok: string) => {
    const existing = overrideOf(item.id);
    const prev = { price: existing?.price ?? null, isAvailable: existing?.isAvailable ?? true };
    void act(
      () => writeBranchOverride(menuId, item.id, branch.id, { price, isAvailable }, existing),
      ok,
      { kind: "menu", menuId },
      {
        write: () => writeBranchOverride(menuId, item.id, branch.id, prev, undefined),
        ok: `${item.productName} at ${branch.name} is back how it was.`,
      },
    );
  };

  const renderRow = (item: MenuItemDto, sectionActive = true) => {
    const override = overrideOf(item.id);
    const soldHere = override?.isAvailable ?? true;
    const sharedOff = !item.productIsActive
      ? "Not selling anywhere"
      : !sectionActive
        ? "Group hidden from customers"
        : !item.isAvailable
          ? "Not selling at any branch"
          : null;
    return (
      <BranchFoodRow
        key={item.id}
        item={item}
        sizes={sizesByProduct.get(item.productId) ?? []}
        act={act}
        product={productById.get(item.productId)}
        branch={branch}
        soldHere={soldHere}
        sharedOff={sharedOff}
        branchPrice={override?.price ?? null}
        different={overrideDiffers(override)}
        ready={overridesReady && !busy}
        canManage={canManage}
        onToggleSold={() =>
          setOverride(
            item,
            override?.price ?? null,
            !soldHere,
            !soldHere
              ? `${item.productName} is sold at ${branch.name} again.`
              : `${item.productName} is not sold at ${branch.name}. Other branches still sell it.`,
          )
        }
        onSavePrice={(value) =>
          setOverride(item, value, soldHere, `${item.productName} at ${branch.name} is now ${money(value, item.currency)}.`)
        }
        onReset={() =>
          setOverride(item, null, soldHere, `${item.productName} at ${branch.name} is back to the menu price.`)
        }
      />
    );
  };

  // Whole-group sold-here (moved here from the builder branch view so
  // consolidating homes loses no capability): off writes branch
  // overrides in bulk; on restores each food, keeping any branch price.
  const setGroupSoldHere = (sectionItems: MenuItemDto[], sectionName: string, sold: boolean) => {
    void act(
      async () => {
        if (sold) {
          for (const item of sectionItems) {
            const override = overrideOf(item.id);
            if (!override || override.isAvailable) continue;
            if (override.price == null)
              await catalogApi.clearBranchOverride(menuId, item.id, branch.id, override.concurrencyStamp);
            else
              await catalogApi.setBranchOverride(menuId, item.id, branch.id, {
                price: override.price,
                isAvailable: true,
                ...(override.concurrencyStamp ? { concurrencyStamp: override.concurrencyStamp } : {}),
              });
          }
        } else {
          const ids = sectionItems
            .filter((i) => overrideOf(i.id)?.isAvailable !== false)
            .map((i) => i.id);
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
        ? `Everything in ${sectionName} is sold at ${branch.name}.`
        : `${sectionName} is not sold at ${branch.name}. Other branches still sell it.`,
      { kind: "menu", menuId },
    );
  };
  const groupButtons = (sectionItems: MenuItemDto[], sectionName: string) => {
    if (!canManage || sectionItems.length === 0) return null;
    const anyNotSold = sectionItems.some((i) => overrideOf(i.id)?.isAvailable === false);
    const anySold = sectionItems.some((i) => overrideOf(i.id)?.isAvailable !== false);
    return (
      <span className="ms-2 inline-flex flex-wrap gap-1 align-middle">
        {anySold ? (
          <Button size="compact" variant="ghost" disabled={!overridesReady || busy}
            onClick={() => setGroupSoldHere(sectionItems, sectionName, false)}>
            Not sold at {branch.name} (whole group)
          </Button>
        ) : null}
        {anyNotSold ? (
          <Button size="compact" variant="ghost" disabled={!overridesReady || busy}
            onClick={() => setGroupSoldHere(sectionItems, sectionName, true)}>
            Sell whole group at {branch.name}
          </Button>
        ) : null}
      </span>
    );
  };

  return (
    <section id="branch-foods-list" aria-label={`Foods at ${branch.name}`} className="mb-8 scroll-mt-36">
      <h2 className="mb-1 text-base font-bold">Foods at {branch.name}</h2>
      <p className="mb-3 text-sm text-muted">
        Tap a price to make it different at {branch.name} only. “Use menu price” puts it back to the
        shared menu price.
        {!menuShowsHere ? ` This menu is not shown at ${branch.name}, so changes here will not show to its customers.` : ""}
      </p>
      {sortByDisplayOrder(detail.sections).map((section) => {
        const items = itemsOf(section.id);
        if (needle && items.length === 0) return null;
        return (
          <div key={section.id} className="mb-5">
            <h3 className="mb-2 text-base font-bold">
              {section.name}
              {!section.isActive ? <span className="ms-2 text-sm font-normal text-muted">(hidden group)</span> : null}
              {groupButtons(detail.items.filter((i) => (i.sectionId ?? null) === section.id), section.name)}
            </h3>
            <ul className="space-y-2">{items.map((item) => renderRow(item, section.isActive))}</ul>
            {items.length === 0 ? <p className="text-sm text-muted">Nothing in this group yet.</p> : null}
          </div>
        );
      })}
      {itemsOf(null).length > 0 ? (
        <div className="mb-5">
          <h3 className="mb-2 text-base font-bold">Other foods</h3>
          <ul className="space-y-2">{itemsOf(null).map((item) => renderRow(item))}</ul>
        </div>
      ) : null}
      {needle && detail.items.every((i) => !i.productName.toLowerCase().includes(needle)) ? (
        <p className="text-sm text-muted">No food with that name on this menu.</p>
      ) : null}
    </section>
  );
}

function BranchFoodRow({
  item,
  sizes,
  act,
  product,
  branch,
  soldHere,
  sharedOff,
  branchPrice,
  different,
  ready,
  canManage,
  onToggleSold,
  onSavePrice,
  onReset,
}: {
  item: MenuItemDto;
  sizes: import("./api").VariantDto[];
  act: ActFn;
  product?: ProductDto;
  branch: BranchSummaryDto;
  soldHere: boolean;
  sharedOff: string | null;
  branchPrice: number | null;
  different: boolean;
  ready: boolean;
  canManage: boolean;
  onToggleSold: () => void;
  onSavePrice: (value: number) => void;
  onReset: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [priceText, setPriceText] = useState("");
  const [jump, setJump] = useState<number | null>(null);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const legPrice = builderPriceLeg(item, product?.basePrice);
  const effectivePrice = branchPrice ?? legPrice;
  const sized = builderHasVariants(item, item.variantFromPrice);
  // What the customer actually pays here after the food's discount.
  const paysHere = !sized && effectivePrice != null
    ? discountedPreview(effectivePrice, discountDraftOf(product))
    : null;
  return (
    <ListCard as="li" divide={false} className={`px-3 py-3 ${soldHere && !sharedOff ? "" : "opacity-75"}`}>
      <div className="flex flex-wrap items-center gap-2">
        {product?.imageUrl ? (
          <img src={resolveMediaUrl(product.imageUrl) ?? undefined} srcSet={mediaSrcSet(product.imageUrl)} sizes="48px" alt="" className="h-12 w-12 shrink-0 rounded-control object-cover" loading="lazy" decoding="async" width={48} height={48} referrerPolicy="no-referrer" />
        ) : (
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-control bg-brand-soft text-base font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1 basis-40 break-words">
          <span className="font-semibold">{item.productName}</span> <DealBadge product={product} /> <DiscountBadge product={product} />{" "}
          {different ? <Badge tone="info">Different at this branch</Badge> : null}
          <DealComponentsLine product={product} />
          <span className="block text-sm text-muted">
            {sized
              ? `Sizes${item.variantFromPrice != null ? ` from ${money(item.variantFromPrice, item.currency)}` : ""} — customer pays the size price; a size can cost a different price at ${branch.name} below`
              : branchPrice != null
                ? `One price: ${legPrice != null ? money(legPrice, item.currency) : "no price"} · at ${branch.name}: ${money(branchPrice, item.currency)}`
                : `One price everywhere: ${legPrice != null ? money(legPrice, item.currency) : "no price yet"}`}
            {paysHere != null ? (
              <span className="block">With the discount, customers pay {money(paysHere, item.currency)} here.</span>
            ) : null}
            {sharedOff ? <span className="block font-medium text-warning">{sharedOff} — change that on the shared menu.</span> : null}
          </span>
        </span>
        {sized ? (
          branchPrice != null && canManage ? (
            <span className="flex flex-wrap items-center gap-1 text-sm text-muted">
              An old single branch price ({money(branchPrice, item.currency)}) is saved but does not change size prices — set each size below.
              <Button size="compact" variant="ghost" disabled={!ready} onClick={onReset}>Remove it</Button>
            </span>
          ) : null
        ) : editing && canManage ? (
          <span className="flex flex-wrap items-end gap-1">
            <InlineField label={`Different price for ${item.productName} at ${branch.name} (${currencyLabel(item.currency)})`} htmlFor={`branch-price-${branch.id}-${item.id}`}>
              <Input
                id={`branch-price-${branch.id}-${item.id}`}
                type="text" inputMode="decimal" min={0} step="0.01"
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
                className="max-w-28"
                autoFocus
              />
            </InlineField>
            <Button
              size="compact"
              disabled={!ready || priceText.trim() === "" || "error" in parseMoney(priceText, { label: "branch price" })}
              onClick={() => {
                const parsed = parseMoney(priceText, { label: "branch price" });
                if ("error" in parsed || parsed.value == null) return;
                if (parsed.value === 0) {
                  confirmZero(`${item.productName} will be free at ${branch.name}. Is that right?`, () => {
                    setEditing(false);
                    onSavePrice(0);
                  });
                  return;
                }
                if (isLargePriceJump(legPrice, parsed.value)) {
                  setJump(parsed.value);
                  return;
                }
                setEditing(false);
                onSavePrice(parsed.value);
              }}
            >
              Save price here
            </Button>
            <Button size="compact" variant="ghost" onClick={() => setEditing(false)}>Go back</Button>
          </span>
        ) : canManage ? (
          <span className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              disabled={!ready}
              aria-label={`Set a different price for ${item.productName} at ${branch.name}`}
              title="Tap to set a different price at this branch"
              className="min-h-touch rounded-control px-2 font-bold text-brand-deep underline decoration-dotted"
              onClick={() => {
                setPriceText(effectivePrice == null ? "" : String(effectivePrice));
                setEditing(true);
              }}
            >
              {effectivePrice != null ? money(effectivePrice, item.currency) : "Add price"}
            </button>
            {branchPrice != null ? (
              <Button size="compact" variant="ghost" disabled={!ready} onClick={onReset}>
                Use menu price
              </Button>
            ) : null}
          </span>
        ) : (
          <span className="font-semibold">{effectivePrice != null ? money(effectivePrice, item.currency) : "No price"}</span>
        )}
        {canManage ? (
          <AvailabilitySwitch
            checked={soldHere && !sharedOff}
            subject={`${item.productName} at ${branch.name}`}
            onLabel="Sold here"
            offLabel={sharedOff ?? "Not sold here"}
            disabled={sharedOff !== null || !ready}
            onToggle={onToggleSold}
          />
        ) : (
          <Badge tone={soldHere && !sharedOff ? "success" : "warning"}>
            {sharedOff ?? (soldHere ? "Sold here" : "Not sold here")}
          </Badge>
        )}
      </div>
      {sized && sizes.length > 0 ? (
        <div className="mt-3">
          <BranchSizePriceRows
            productName={item.productName}
            sizes={sizes}
            branches={[branch]}
            currency={item.currency}
            canManage={canManage}
            ready={ready}
            act={(fn, ok, undo) => act(fn, ok, { kind: "products", productIds: [item.productId] }, undo)}
          />
        </div>
      ) : null}
      {sized && sizes.length === 0 ? (
        <p className="mt-2 text-sm text-muted">Loading sizes…</p>
      ) : null}
      <ConfirmDialog
        open={jump != null}
        title="That is a big price change"
        body={
          jump != null
            ? `${item.productName} is ${legPrice != null ? money(legPrice, item.currency) : "the menu price"} at other branches. At ${branch.name} it will be ${money(jump, item.currency)}, and customers there will see it now. Is that right?`
            : ""
        }
        confirmLabel="Yes, use this price"
        onClose={() => setJump(null)}
        onConfirm={() => {
          const value = jump;
          setJump(null);
          setEditing(false);
          if (value != null) onSavePrice(value);
        }}
      />
      {zeroDialog}
    </ListCard>
  );
}

function BranchChoices({
  branch,
  groups,
  groupsLoading,
  groupsError,
  onRetryGroups,
  choiceOverrides,
  overridesReady,
  overridesError,
  onRetryOverrides,
  search,
  canManage,
  busy,
  act,
}: {
  branch: BranchSummaryDto;
  groups: ModifierGroupDto[];
  groupsLoading: boolean;
  groupsError: boolean;
  onRetryGroups: () => void;
  choiceOverrides: BranchModifierOverrideDto[];
  overridesReady: boolean;
  overridesError: boolean;
  onRetryOverrides: () => void;
  search: string;
  canManage: boolean;
  busy: boolean;
  act: ActFn;
}) {
  const needle = search.trim().toLowerCase();
  const overrideOf = (modifierId: string) =>
    choiceOverrides.find((o) => o.modifierId === modifierId && o.branchId === branch.id);
  const shownGroups = sortByDisplayOrder(groups)
    .map((g) => ({
      group: g,
      choices: sortByDisplayOrder(g.modifiers).filter(
        (c) => !needle || c.name.toLowerCase().includes(needle) || g.name.toLowerCase().includes(needle),
      ),
    }))
    .filter(({ choices }) => choices.length > 0);

  return (
    <section aria-label={`Extra choices at ${branch.name}`}>
      <h2 className="mb-1 text-base font-bold">Extra choices at {branch.name}</h2>
      <p className="mb-3 text-sm text-muted">
        A choice normally adds the same extra price everywhere. Tap an extra price to make it
        different at {branch.name} only. “Use menu price” puts it back.
      </p>
      {groupsError ? (
        <div className="mb-4">
          <ErrorState message="Extra choices could not be loaded." onRetry={onRetryGroups} />
        </div>
      ) : null}
      {overridesError ? (
        <div className="mb-4">
          <ErrorState
            message={`${branch.name} extra-choice prices could not be loaded. Nothing can be changed until they load.`}
            onRetry={onRetryOverrides}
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
        <div key={group.id} className="mb-5">
          <h3 className="mb-2 text-base font-bold">
            {group.name}
            {!group.isActive ? <span className="ms-2 text-sm font-normal text-muted">(off)</span> : null}
            {(group.assignedProducts ?? []).length > 0 ? (
              <span className="block text-sm font-normal text-muted">
                Used by: {(group.assignedProducts ?? []).map((p) => p.productName).join(", ")}
              </span>
            ) : null}
          </h3>
          <ul className="space-y-2">
            {choices.map((choice) => (
              <BranchChoiceRow
                key={choice.id}
                group={group}
                choice={choice}
                branch={branch}
                override={overrideOf(choice.id)}
                ready={overridesReady && !busy}
                canManage={canManage}
                act={act}
              />
            ))}
          </ul>
        </div>
      ))}
      {needle && groups.length > 0 && shownGroups.length === 0 ? (
        <p className="text-sm text-muted">No choice with that name.</p>
      ) : null}
    </section>
  );
}

function BranchChoiceRow({
  group,
  choice,
  branch,
  override,
  ready,
  canManage,
  act,
}: {
  group: ModifierGroupDto;
  choice: ModifierDto;
  branch: BranchSummaryDto;
  override?: BranchModifierOverrideDto;
  ready: boolean;
  canManage: boolean;
  act: ActFn;
}) {
  const [editing, setEditing] = useState(false);
  const [priceText, setPriceText] = useState("");
  const [jump, setJump] = useState<number | null>(null);
  const { confirmZero, dialog: zeroDialog } = useZeroPriceConfirm();
  const effective = branchChoicePrice(choice.priceDelta, override);
  const affected = (group.assignedProducts ?? []).map((p) => p.productId);
  // A group no food uses changes nothing customer-visible: say so
  // plainly instead of the misleading "not on a live menu yet".
  const scope: PublishScope =
    affected.length > 0
      ? { kind: "products", productIds: affected }
      : { kind: "none", note: "No food uses this group yet, so customers do not see a change." };
  const label = (value: number) => (value > 0 ? `+${money(value)}` : "free");
  return (
    <ListCard as="li" divide={false} className={`px-3 py-3 ${choice.isActive ? "" : "opacity-75"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 basis-40 break-words">
          <span className="font-semibold">{choice.name}</span>{" "}
          {override ? <Badge tone="info">Different at this branch</Badge> : null}
          {!choice.isActive ? <Badge tone="neutral">Off</Badge> : null}
          <span className="block text-sm text-muted">
            {override
              ? `Extra everywhere: ${label(choice.priceDelta)} · at ${branch.name}: ${label(effective)}`
              : `Extra everywhere: ${label(choice.priceDelta)}`}
          </span>
        </span>
        {editing && canManage ? (
          <span className="flex flex-wrap items-end gap-1">
            <InlineField label={`Different extra price for ${choice.name} at ${branch.name} (${currencyLabel()})`} htmlFor={`branch-choice-price-${branch.id}-${choice.id}`}>
              <Input
                id={`branch-choice-price-${branch.id}-${choice.id}`}
                type="text" inputMode="decimal" min={0} step="0.01"
                value={priceText}
                onChange={(e) => setPriceText(e.target.value)}
                className="max-w-28"
                autoFocus
              />
            </InlineField>
            <Button
              size="compact"
              disabled={!ready || priceText.trim() === "" || "error" in parseMoney(priceText, { label: "branch extra price" })}
              onClick={() => {
                const parsed = parseMoney(priceText, { label: "branch extra price" });
                if ("error" in parsed || parsed.value == null) return;
                const value = parsed.value;
                const save = () => {
                  setEditing(false);
                  void act(
                    () => catalogApi.setBranchModifierPrice(branch.id, choice.id, value),
                    `${choice.name} at ${branch.name} now adds ${label(value)}.`,
                    scope,
                    {
                      write: async () => {
                        if (override) await catalogApi.setBranchModifierPrice(branch.id, choice.id, override.priceDelta);
                        else await catalogApi.clearBranchModifierPrice(branch.id, choice.id);
                      },
                      ok: `${choice.name} at ${branch.name} is back how it was.`,
                    },
                  );
                };
                if (value === 0) {
                  confirmZero(`${choice.name} will be free at ${branch.name}. Is that right?`, save);
                  return;
                }
                if (isLargePriceJump(choice.priceDelta, value)) {
                  setJump(value);
                  return;
                }
                save();
              }}
            >
              Save price here
            </Button>
            <Button size="compact" variant="ghost" onClick={() => setEditing(false)}>Go back</Button>
          </span>
        ) : canManage ? (
          <span className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              disabled={!ready}
              aria-label={`Set a different extra price for ${choice.name} at ${branch.name}`}
              title="Tap to set a different extra price at this branch"
              className="min-h-touch rounded-control px-2 font-bold text-brand-deep underline decoration-dotted"
              onClick={() => {
                setPriceText(String(effective));
                setEditing(true);
              }}
            >
              {label(effective)}
            </button>
            {override ? (
              <Button
                size="compact" variant="ghost" disabled={!ready}
                onClick={() =>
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
                  )
                }
              >
                Use menu price
              </Button>
            ) : null}
          </span>
        ) : (
          <span className="font-semibold">{label(effective)}</span>
        )}
      </div>
      <ConfirmDialog
        open={jump != null}
        title="That is a big price change"
        body={
          jump != null
            ? `${choice.name} adds ${label(choice.priceDelta)} at other branches. At ${branch.name} it will add ${label(jump)}, and customers there will see it now. Is that right?`
            : ""
        }
        confirmLabel="Yes, use this price"
        onClose={() => setJump(null)}
        onConfirm={() => {
          const value = jump;
          setJump(null);
          setEditing(false);
          if (value != null)
            void act(
              () => catalogApi.setBranchModifierPrice(branch.id, choice.id, value),
              `${choice.name} at ${branch.name} now adds ${label(value)}.`,
              scope,
            );
        }}
      />
      {zeroDialog}
    </ListCard>
  );
}

/**
 * Prices matrix overview (owner 2027-01-01): foods × branches, only
 * differences highlighted. Read-mostly — tapping a cell opens that
 * branch's list on that food, where sizes/extra choices/group bulk
 * live. The table scrolls sideways inside itself only, with the
 * food column stuck; tabs never scroll.
 */
function PricesMatrix({
  detail,
  overrides,
  branches,
  productById,
  search,
  diffOnly,
  onDiffOnly,
  onPick,
}: {
  detail: MenuDetail;
  overrides: { menuItemId: string; branchId: string; price?: number | null; isAvailable: boolean }[];
  branches: BranchSummaryDto[];
  productById: Map<string, ProductDto>;
  search: string;
  diffOnly: boolean;
  onDiffOnly: (v: boolean) => void;
  onPick: (branchId: string, foodName: string) => void;
}) {
  const needle = search.trim().toLowerCase();
  const sizedIds = [
    ...new Set(detail.items.filter((i) => builderHasVariants(i, i.variantFromPrice)).map((i) => i.productId)),
  ];
  const variantOverrides = useQueries({
    queries: branches.map((b) => ({
      queryKey: ["catalog", "branch-variant-overrides", b.id],
      queryFn: () => catalogApi.listBranchVariantOverrides(b.id),
      enabled: sizedIds.length > 0,
    })),
  });
  const overrideOf = (itemId: string, branchId: string) =>
    overrides.find((o) => o.menuItemId === itemId && o.branchId === branchId);
  const sizeDiffers = (productId: string, branchIdx: number) =>
    (variantOverrides[branchIdx]?.data ?? []).some((o) => o.productId === productId);
  const rowDiffers = (item: MenuItemDto) =>
    branches.some((b, i) => overrideDiffers(overrideOf(item.id, b.id)) || sizeDiffers(item.productId, i));
  const items = sortByDisplayOrder(detail.items).filter(
    (i) => (!needle || i.productName.toLowerCase().includes(needle)) && (!diffOnly || rowDiffers(i)),
  );
  if (branches.length < 2) return null;
  return (
    <section aria-label="Prices overview" className="mb-6">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-bold">Overview — where branches differ</h2>
        <button
          type="button"
          aria-pressed={diffOnly}
          onClick={() => onDiffOnly(!diffOnly)}
          className={`min-h-touch rounded-control border px-3 text-sm font-semibold lg:min-h-10 ${
            diffOnly ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
          }`}
        >
          Differences only
        </button>
        <span className="text-sm text-muted">Tap a box to change that branch.</span>
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted">
          {diffOnly ? "No differences — every branch sells the same menu at the same prices." : "No food with that name on this menu."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Food prices and sold here, per branch</caption>
            <thead>
              <tr className="border-b border-line text-start">
                <th scope="col" className="sticky start-0 z-10 min-w-36 bg-surface px-3 py-2 text-start font-bold">
                  Food
                </th>
                {branches.map((b) => (
                  <th key={b.id} scope="col" className="min-w-28 px-2 py-2 text-start font-bold">
                    {b.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const product = productById.get(item.productId);
                const shared = builderPriceLeg(item, product?.basePrice);
                const sized = builderHasVariants(item, item.variantFromPrice);
                return (
                  <tr key={item.id} className="border-b border-line last:border-0">
                    <th scope="row" className="sticky start-0 z-10 bg-surface px-3 py-1.5 text-start font-semibold">
                      {item.productName}
                      <span className="block text-xs font-normal text-muted">
                        {sized
                          ? `Sizes${item.variantFromPrice != null ? ` from ${money(item.variantFromPrice, item.currency)}` : ""}`
                          : shared != null
                            ? `Menu price ${money(shared, item.currency)}`
                            : "No price yet"}
                      </span>
                    </th>
                    {branches.map((b, branchIdx) => {
                      const o = overrideOf(item.id, b.id);
                      const notSold = o?.isAvailable === false;
                      const diffPrice = !sized && o?.price != null;
                      const sizeDiff = sized && sizeDiffers(item.productId, branchIdx);
                      const label = notSold
                        ? "Not sold"
                        : diffPrice
                          ? money(o.price as number, item.currency)
                          : sizeDiff
                            ? "Sizes differ"
                            : sized
                              ? "Same sizes"
                              : shared != null
                                ? money(shared, item.currency)
                                : "—";
                      return (
                        <td key={b.id} className="px-1 py-1">
                          <button
                            type="button"
                            aria-label={`${item.productName} at ${b.name}: ${label}. Change it`}
                            onClick={() => onPick(b.id, item.productName)}
                            className={`min-h-touch w-full rounded-control px-2 py-1 text-start font-semibold lg:min-h-10 ${
                              notSold
                                ? "bg-warning/15 text-warning"
                                : diffPrice || sizeDiff
                                  ? "bg-brand-soft text-brand-deep"
                                  : "font-normal text-muted hover:bg-brand-soft/60"
                            }`}
                          >
                            {label}
                            {diffPrice || sizeDiff ? (
                              <span className="block text-xs font-normal">Different</span>
                            ) : null}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
