import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { Button, buttonClasses } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge, SkeletonPage } from "@/components/ui/misc";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, PageHeader, problemMessage } from "@/components/shared";
import { money } from "@/lib/format";
import { storeApi, type BranchSummaryDto } from "@/features/store-admin/api";
import {
  catalogApi,
  type BranchModifierOverrideDto,
  type BranchVariantOverrideDto,
  type MenuItemDto,
  type ProductDto,
} from "./api";
import {
  branchChoicePrice,
  branchStatusWord,
  builderDisplayPrice,
  builderHasVariants,
  builderPriceLeg,
  discountDraftOf,
  isArchivedMenu,
  previewCardPrice,
  previewFoodPrice,
  previewGroupProblem,
  sortByDisplayOrder,
} from "./menuLogic";
import { PlanMenuNote } from "./PlanMenuNote";
import { DealBadge, DealComponentsLine, DiscountBadge } from "./productForm";
import { mediaSrcSet, resolveMediaUrl } from "@/lib/mediaUrl";

/**
 * Preview (2026-12-16): the DRAFT menu as a customer would see it,
 * including changes that are not live yet, at a chosen branch. This is
 * only a look — ordering, cart and checkout do not exist here.
 */
export default function PreviewPage() {
  const [params, setParams] = useSearchParams();
  const menus = useQuery({ queryKey: ["catalog", "menus", "all"], queryFn: catalogApi.listAllMenus });
  const defaultMenu = useQuery({ queryKey: ["catalog", "menus", "default"], queryFn: catalogApi.getDefaultMenu });
  const branches = useQuery({ queryKey: ["store", "branches", "summary"], queryFn: storeApi.listBranchSummaries });
  // The URL owns the chosen menu: a ?menuId= deep link arriving
  // while this page is already open (or Back/Forward) must change
  // the preview, and picking a menu updates the link to share.
  const requestedMenuId = params.get("menuId") ?? defaultMenu.data?.id ?? null;
  // An unknown ?menuId= must not load a phantom menu: fall back to the
  // main menu and say so. A closed (archived) menu stays selectable
  // below, labelled, so the selector value is always among its options.
  const menuKnown =
    !menus.data || !requestedMenuId || menus.data.some((m) => m.id === requestedMenuId);
  const menuId = menuKnown ? requestedMenuId : (defaultMenu.data?.id ?? null);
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
  const [branchId, setBranchId] = useState<string | null>(null); // null = shared menu prices
  // With exactly one branch, its different prices ARE the customer
  // prices — preview them instead of shared prices.
  const onlyBranch = (branches.data ?? []).length === 1 ? (branches.data ?? [])[0] : undefined;
  const effectiveBranchId = branchId ?? onlyBranch?.id ?? null;
  const branch: BranchSummaryDto | undefined = (branches.data ?? []).find(
    (b) => b.id === effectiveBranchId,
  );
  // Sized foods: each size can cost a different price at this
  // branch — preview must show the branch size price, not the
  // shared one (correctness fix, owner 2027-01-01).
  const variantOverrides = useQuery({
    queryKey: ["catalog", "branch-variant-overrides", effectiveBranchId],
    queryFn: () => catalogApi.listBranchVariantOverrides(effectiveBranchId as string),
    enabled: !!effectiveBranchId,
  });
  const sizedProductIds = [
    ...new Set(
      (detail.data?.items ?? [])
        .filter((i) => builderHasVariants(i, i.variantFromPrice))
        .map((i) => i.productId),
    ),
  ];
  const sizedDetails = useQueries({
    queries: sizedProductIds.map((productId) => ({
      queryKey: ["catalog", "product-detail", productId],
      queryFn: () => catalogApi.getProductDetail(productId),
      enabled: !!effectiveBranchId,
    })),
  });
  const branchVariantFromPrice = (item: MenuItemDto): number | null | undefined => {
    if (!effectiveBranchId || !builderHasVariants(item, item.variantFromPrice)) return undefined;
    const idx = sizedProductIds.indexOf(item.productId);
    const variants = (sizedDetails[idx]?.data?.variants ?? []).filter((v) => v.isActive);
    if (variants.length === 0) return undefined;
    return Math.min(
      ...variants.map(
        (v) =>
          (variantOverrides.data ?? []).find((o) => o.variantId === v.id && o.branchId === effectiveBranchId)
            ?.price ?? v.price,
      ),
    );
  };
  const choiceOverrides = useQuery({
    queryKey: ["catalog", "branch-modifier-overrides", effectiveBranchId],
    queryFn: () => catalogApi.listBranchModifierOverrides(effectiveBranchId as string),
    enabled: !!effectiveBranchId,
  });
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  // MVP-12: preview one way of ordering at a time, like customers see.
  const [channel, setChannel] = useState<"all" | "delivery" | "takeaway" | "dineIn" | "whatsApp">("all");
  const inChannel = (i: MenuItemDto) =>
    channel === "all" ? true
    : channel === "delivery" ? i.delivery
    : channel === "takeaway" ? i.takeaway
    : channel === "dineIn" ? i.dineIn
    : i.whatsAppOrdering;

  const productById = useMemo(() => {
    const map = new Map<string, ProductDto>();
    for (const p of products.data ?? []) map.set(p.id, p);
    return map;
  }, [products.data]);

  const overrideOf = (itemId: string) =>
    effectiveBranchId
      ? (overrides.data ?? []).find((o) => o.menuItemId === itemId && o.branchId === effectiveBranchId)
      : undefined;

  const sections = sortByDisplayOrder(detail.data?.sections ?? []).filter((s) => s.isActive);
  const itemsOf = (sectionId: string | null) =>
    sortByDisplayOrder((detail.data?.items ?? []).filter((i) => (i.sectionId ?? null) === sectionId)).filter(
      (i) => i.productIsActive && inChannel(i),
    );
  const openItem = (detail.data?.items ?? []).find((i) => i.id === openItemId) ?? null;
  const jumpTo = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  if (menus.isLoading || defaultMenu.isLoading) return <SkeletonPage />;

  return (
    <div>
      <PageHeader
        title="Preview your menu"
        scope="Whole shop — one menu, branch prices can differ"
        subtitle="Your menu as customers see it."
      />
      <PlanMenuNote />
      <div
        role="status"
        className="mb-2.5 flex items-start gap-2 rounded-card border border-warning/60 bg-warning/10 px-3 py-2"
      >
        <Eye className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
        <p className="text-sm">
          <span className="font-bold">Preview.</span>{" "}
          <span className="text-muted">Customers cannot order from here.
            {detail.data
              ? detail.data.menu.isPublished && !detail.data.menu.hasUnpublishedChanges
                ? " This menu is live and has no unpublished changes."
                : detail.data.menu.isPublished
                  ? " Your live menu still shows the previous version until you put these changes live."
                  : " This menu is not live yet, so customers cannot see it."
              : ""}
          </span>
        </p>
      </div>

      {menus.isError || defaultMenu.isError ? (
        <ErrorState
          message={problemMessage(menus.error ?? defaultMenu.error)}
          onRetry={() => { void menus.refetch(); void defaultMenu.refetch(); }}
        />
      ) : null}
      {!menuKnown ? (
        <p className="mb-4 rounded-card border border-warning/50 bg-warning/10 p-3" role="status">
          That menu link was not recognised, so your main menu is shown instead.
        </p>
      ) : null}
      {branches.isError ? (
        <div className="mb-4">
          <ErrorState
            message="Your branches could not be loaded, so shared menu prices are shown."
            onRetry={() => void branches.refetch()}
          />
        </div>
      ) : null}
      {products.isError ? (
        <div className="mb-4">
          <ErrorState
            message="Your foods list could not be loaded, so some prices and pictures may be missing."
            onRetry={() => void products.refetch()}
          />
        </div>
      ) : null}
      {onlyBranch ? (
        <p className="mb-4 text-sm text-muted" role="status">
          Prices at {onlyBranch.name}
          {branchStatusWord(onlyBranch.status) ? ` (${branchStatusWord(onlyBranch.status)})` : ""} are shown.
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-end gap-3">
        {(menus.data ?? []).filter((m) => !isArchivedMenu(m.status)).length > 1 ? (
          <div>
            <label htmlFor="previewMenuPick" className="mb-1 block text-sm font-medium">Which menu?</label>
            <Select
              id="previewMenuPick"
              value={menuId ?? ""}
              onChange={(e) => {
                const next = new URLSearchParams(params);
                next.set("menuId", e.target.value);
                setParams(next);
              }}
              className="max-w-60"
            >
              {(menus.data ?? [])
                .filter((m) => !isArchivedMenu(m.status) || m.id === menuId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}{m.isDefault ? " (main menu)" : ""}{isArchivedMenu(m.status) ? " (closed)" : m.isPublished ? "" : " (not live)"}
                  </option>
                ))}
            </Select>
          </div>
        ) : null}
        {(branches.data ?? []).length > 1 ? (
          <div>
            <p className="mb-1 text-sm font-medium" id="previewBranchLabel">See prices at</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="previewBranchLabel">
              <button
                type="button"
                aria-pressed={branchId === null}
                onClick={() => setBranchId(null)}
                className={`min-h-touch rounded-control border px-3 text-sm font-bold transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm ${
                  branchId === null ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
                }`}
              >
                Shared menu
              </button>
              {(branches.data ?? []).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  aria-pressed={branchId === b.id}
                  onClick={() => setBranchId(b.id)}
                  className={`min-h-touch rounded-control border px-3 text-sm font-bold transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm ${
                    branchId === b.id ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
                  }`}
                >
                  {b.name}{branchStatusWord(b.status) ? ` (${branchStatusWord(b.status)})` : ""}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
      <div className="mb-4">
        <p className="mb-1 text-sm font-medium" id="previewChannelLabel">Show foods for</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-labelledby="previewChannelLabel">
          {(
            [
              ["all", "Everything"],
              ["delivery", "Delivery"],
              ["takeaway", "Takeaway"],
              ["dineIn", "Dine-in"],
              ["whatsApp", "WhatsApp"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={channel === value}
              onClick={() => setChannel(value)}
              className={`min-h-touch rounded-control border px-3 text-sm font-bold transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm ${
                channel === value ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {channel !== "all" ? (
          <p className="mt-1 text-sm text-muted" role="status">
            Only foods offered for {channel === "dineIn" ? "dine-in" : channel} are shown, like customers see.
          </p>
        ) : null}
      </div>
      {branch && detail.data && detail.data.branchIds.length > 0 && !detail.data.branchIds.includes(branch.id) ? (
        <p className="mb-4 rounded-card border border-warning/50 bg-warning/10 p-3" role="status">
          This menu is not shown at {branch.name}. You are still seeing its foods and that branch's
          different prices, so you can check them.
        </p>
      ) : null}
      {overrides.isError && effectiveBranchId ? (
        <div className="mb-4">
          <ErrorState
            message={`${branch?.name ?? "Branch"} prices could not be loaded, so shared prices are shown.`}
            onRetry={() => void overrides.refetch()}
          />
        </div>
      ) : null}

      {choiceOverrides.isError && effectiveBranchId ? (
        <div className="mb-4">
          <ErrorState
            message={`${branch?.name ?? "Branch"} extra-choice prices could not be loaded, so usual extra prices are shown in the food popup.`}
            onRetry={() => void choiceOverrides.refetch()}
          />
        </div>
      ) : null}
      {detail.isLoading ? <SkeletonPage /> : null}
      {detail.isError ? <ErrorState message={problemMessage(detail.error)} onRetry={() => void detail.refetch()} /> : null}

      {detail.data && detail.data.items.length === 0 ? (
        <EmptyState
          kind="first-run"
          title="Nothing to preview yet"
          body="Add groups and foods in Menu, then come back here to see them as a customer would."
          action={
            <Link to="/app/menu/builder" className={buttonClasses({ size: "compact" })}>
              Open Menu
            </Link>
          }
        />
      ) : null}

      {detail.data && detail.data.items.length > 0 ? (
        <>
          <nav aria-label="Jump to a group" className="mb-4 flex flex-wrap gap-1.5">
            {sections
              .filter((s) => itemsOf(s.id).length > 0)
              .map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => jumpTo(`preview-group-${s.id}`)}
                  className="min-h-touch shrink-0 rounded-control border border-line bg-surface px-3 text-sm font-bold text-ink transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm"
                >
                  {s.name}
                </button>
              ))}
            {itemsOf(null).length > 0 ? (
              <button
                type="button"
                onClick={() => jumpTo("preview-group-other")}
                className="min-h-touch shrink-0 rounded-control border border-line bg-surface px-3 text-sm font-bold text-ink transition active:scale-95 lg:min-h-button sm:px-3.5 sm:text-sm"
              >
                Other foods
              </button>
            ) : null}
          </nav>

          {sections.map((section) => {
            const items = itemsOf(section.id);
            if (items.length === 0) return null;
            return (
              <section key={section.id} id={`preview-group-${section.id}`} aria-label={section.name} className="mb-6 scroll-mt-24">
                <h2 className="mb-2 text-base font-bold">{section.name}</h2>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {items.map((item) => (
                    <PreviewCard
                      key={item.id}
                      item={item}
                      product={productById.get(item.productId)}
                      branch={branch}
                      branchPrice={overrideOf(item.id)?.price ?? null}
                      soldHere={overrideOf(item.id)?.isAvailable ?? true}
                      branchChoiceOverrideCount={choiceOverrides.data?.length}
                      branchVariantFromPrice={branchVariantFromPrice(item)}
                      onOpen={() => setOpenItemId(item.id)}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          {itemsOf(null).length > 0 ? (
            <section id="preview-group-other" aria-label="Other foods" className="mb-6 scroll-mt-24">
              <h2 className="mb-2 text-base font-bold">Other foods</h2>
              <ul className="grid gap-2 sm:grid-cols-2">
                {itemsOf(null).map((item) => (
                  <PreviewCard
                    key={item.id}
                    item={item}
                    product={productById.get(item.productId)}
                    branch={branch}
                    branchPrice={overrideOf(item.id)?.price ?? null}
                    soldHere={overrideOf(item.id)?.isAvailable ?? true}
                    onOpen={() => setOpenItemId(item.id)}
                  />
                ))}
              </ul>
            </section>
          ) : null}
          <p className="text-sm text-muted">
            Foods that are turned off everywhere, and hidden groups, are not shown here — customers
            would not see them either. Sold-out foods stay visible with a “Sold out” badge.
          </p>
        </>
      ) : null}

      {openItem ? (
        <PreviewFoodDialog
          item={openItem}
          product={productById.get(openItem.productId)}
          branch={branch}
          branchPrice={overrideOf(openItem.id)?.price ?? null}
          soldHere={overrideOf(openItem.id)?.isAvailable ?? true}
          choiceOverrides={choiceOverrides.data ?? []}
          variantOverrides={variantOverrides.data ?? []}
          onClose={() => setOpenItemId(null)}
        />
      ) : null}
    </div>
  );
}

function PreviewCard({
  item,
  product,
  branch,
  branchPrice,
  soldHere,
  branchChoiceOverrideCount,
  branchVariantFromPrice,
  onOpen,
}: {
  item: MenuItemDto;
  product?: ProductDto;
  branch?: BranchSummaryDto;
  branchPrice: number | null;
  soldHere: boolean;
  branchChoiceOverrideCount?: number;
  /** Branch-adjusted cheapest size price, when a branch is picked. */
  branchVariantFromPrice?: number | null;
  onOpen: () => void;
}) {
  const legPrice = builderPriceLeg(item, product?.basePrice);
  const sized = builderHasVariants(item, item.variantFromPrice);
  // Same legs as the popup: discount on the leg/size only, then the
  // must-pick minimum (left out with a note at a branch, where choice
  // prices differ and item data cannot derive the branch minimum).
  const card = previewCardPrice({
    legPrice,
    variantFromPrice: branchVariantFromPrice ?? item.variantFromPrice,
    sized,
    branchPrice,
    atBranch: !!branch,
    displayPrice: builderDisplayPrice(item, product?.basePrice),
    discount: discountDraftOf(product),
    branchChoiceOverrideCount,
  });
  const soldOut = !item.isAvailable;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`See ${item.productName} as a customer`}
        className={`flex w-full items-center gap-3 rounded-card border border-line bg-surface px-3 py-3 text-start ${soldOut || !soldHere ? "opacity-75" : ""}`}
      >
        {product?.imageUrl ? (
          <img src={resolveMediaUrl(product.imageUrl) ?? undefined} srcSet={mediaSrcSet(product.imageUrl)} sizes="56px" alt="" className="h-14 w-14 shrink-0 rounded-card object-cover" loading="lazy" decoding="async" width={56} height={56} referrerPolicy="no-referrer" />
        ) : (
          <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center rounded-card bg-brand-soft text-xl font-bold text-brand-deep">
            {item.productName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="text-base font-semibold">{item.productName}</span>{" "}
          {soldOut ? <Badge tone="warning">Sold out</Badge> : null}{" "}
          {branch && !soldHere ? <Badge tone="warning">Not sold at {branch.name}</Badge> : null}{" "}
          <DealBadge product={product} /> <DiscountBadge product={product} />
          <DealComponentsLine product={product} />
          {item.description || product?.description ? (
            <span className="line-clamp-2 break-words text-sm text-muted">
              {item.description ?? product?.description}
            </span>
          ) : null}
          <span className="block text-base font-bold text-brand-deep">
            {card != null ? (
              <>
                {card.isFrom ? "from " : ""}
                {card.total !== card.original ? (
                  <>
                    <span className="me-1 font-normal text-muted line-through">{money(card.original, item.currency)}</span>
                    {money(card.total, item.currency)}
                  </>
                ) : (
                  money(card.total, item.currency)
                )}
                {card.mustPickExtraAtBranch ? (
                  <span className="ms-1 text-sm font-normal text-muted">+ must-pick extras</span>
                ) : null}
                {branch && branchPrice != null && !sized ? (
                  <span className="ms-1 text-sm font-normal text-muted">
                    (one price {legPrice != null ? money(legPrice, item.currency) : "—"})
                  </span>
                ) : null}
              </>
            ) : (
              "No price yet"
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

function PreviewFoodDialog({
  item,
  product,
  branch,
  branchPrice,
  soldHere,
  choiceOverrides,
  variantOverrides,
  onClose,
}: {
  item: MenuItemDto;
  product?: ProductDto;
  branch?: BranchSummaryDto;
  branchPrice: number | null;
  soldHere: boolean;
  choiceOverrides: BranchModifierOverrideDto[];
  variantOverrides: BranchVariantOverrideDto[];
  onClose: () => void;
}) {
  const detail = useQuery({
    queryKey: ["catalog", "product-detail", item.productId],
    queryFn: () => catalogApi.getProductDetail(item.productId),
  });
  const [variantId, setVariantId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);

  const variants = sortByDisplayOrder((detail.data?.variants ?? []).filter((v) => v.isActive));
  // Assignment order is the customer order: the DTO displayOrder is the
  // group's global order, so groups are NOT resorted here.
  const groups = (detail.data?.modifierGroups ?? []).filter((g) => g.isActive);
  const chosenVariant = variants.find((v) => v.id === variantId) ?? null;
  const legPrice = builderPriceLeg(item, product?.basePrice);
  const basePrice = branchPrice ?? legPrice;
  const choiceDelta = (modifierId: string, usual: number) =>
    branchChoicePrice(
      usual,
      branch
        ? choiceOverrides.find((o) => o.modifierId === modifierId && o.branchId === branch.id)
        : undefined,
    );
  const pickedDeltas = groups.flatMap((g) =>
    sortByDisplayOrder(g.modifiers)
      .filter((m) => m.isActive && (picked[g.id] ?? []).includes(m.id))
      .map((m) => choiceDelta(m.id, m.priceDelta)),
  );
  const variantPrice = (v: { id: string; price: number }) =>
    branch
      ? (variantOverrides.find((o) => o.variantId === v.id && o.branchId === branch.id)?.price ?? v.price)
      : v.price;
  const unitPrice = previewFoodPrice({
    basePrice,
    variantPrice: chosenVariant ? variantPrice(chosenVariant) : null,
    discount: discountDraftOf(product),
    choicePriceDeltas: pickedDeltas,
  });
  const problems = groups
    .map((g) => previewGroupProblem(g, (picked[g.id] ?? []).length))
    .filter(Boolean) as string[];
  const needsSize = variants.length > 0 && !chosenVariant;
  const stepperBtn =
    "flex min-w-touch lg:min-w-10 items-center justify-center rounded-card border border-line bg-surface text-base font-extrabold text-ink transition active:scale-95 disabled:opacity-40";

  return (
    <Dialog open onClose={onClose} title={item.productName} wide
        footer={
      <div className="mt-4 flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onClose}>Close preview</Button>
        <Link to={`/app/menu/products/${item.productId}`} className="flex-1">
          <Button variant="ghost" className="w-full">Change this food</Button>
        </Link>
      </div>
        }
      >
      <p className="mb-3 rounded-control bg-warning/10 px-3 py-2 text-sm font-semibold" role="status">
        Preview Mode — ordering is off here. This only shows what a customer would pay.
      </p>
      {product?.imageUrl ? (
        <img src={resolveMediaUrl(product.imageUrl) ?? undefined} srcSet={mediaSrcSet(product.imageUrl)} sizes="640px" alt="" className="mb-3 max-h-52 w-full rounded-card object-cover" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
      ) : null}
      <p className="mb-1">
        <DealBadge product={product} /> <DiscountBadge product={product} />{" "}
        {!item.isAvailable ? <Badge tone="warning">Sold out</Badge> : null}{" "}
        {branch && !soldHere ? <Badge tone="warning">Not sold at {branch.name}</Badge> : null}
      </p>
      <DealComponentsLine product={product} />
      {item.description || product?.description ? (
        <p className="mb-3 break-words text-base text-muted">{item.description ?? product?.description}</p>
      ) : null}
      {branch && branchPrice != null && variants.length === 0 ? (
        <p className="mb-3 text-sm text-muted">
          Price at {branch.name}: {money(branchPrice, item.currency)} (one price{" "}
          {legPrice != null ? money(legPrice, item.currency) : "—"}).
        </p>
      ) : null}
      {detail.isLoading ? <p className="text-sm text-muted">Loading sizes and extra choices…</p> : null}
      {detail.isError ? (
        <ErrorState message="Sizes and extra choices could not be loaded." onRetry={() => void detail.refetch()} />
      ) : null}

      {variants.length > 0 ? (
        <fieldset className="mb-4">
          <legend className="mb-2 text-sm font-semibold text-ink">Choose a size</legend>
          <ul className="space-y-1">
            {variants.map((v) => (
              <li key={v.id}>
                <label className="flex min-h-touch items-center gap-2 rounded-control px-2">
                  <input
                    type="radio"
                    name={`preview-size-${item.id}`}
                    className="h-5 w-5 shrink-0"
                    checked={variantId === v.id}
                    onChange={() => setVariantId(v.id)}
                  />
                  <span className="flex-1">{v.name}</span>
                  <span className="font-semibold">
                    {money(variantPrice(v), item.currency)}
                    {branch && variantPrice(v) !== v.price ? (
                      <span className="ms-1 text-sm font-normal text-muted">
                        (usually {money(v.price, item.currency)})
                      </span>
                    ) : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}

      {groups.map((g) => {
        const choices = sortByDisplayOrder(g.modifiers).filter((m) => m.isActive);
        const problem = previewGroupProblem(g, (picked[g.id] ?? []).length);
        return (
          <fieldset key={g.id} className="mb-4">
            <legend className="mb-1 text-sm font-semibold text-ink">
              {g.name}{" "}
              <span className="text-sm font-normal text-muted">
                {g.isRequired || g.minSelections > 0
                  ? `· pick at least ${Math.max(g.minSelections, g.isRequired ? 1 : 0)}, at most ${g.maxSelections}`
                  : `· optional, pick up to ${g.maxSelections}`}
              </span>
            </legend>
            {choices.length === 0 ? (
              <p className="text-sm font-medium text-danger" role="alert">
                This group has no choices customers can pick — the menu cannot go live until that is fixed.
              </p>
            ) : (
              <ul className="space-y-1">
                {choices.map((m) => {
                  const delta = choiceDelta(m.id, m.priceDelta);
                  const isPicked = (picked[g.id] ?? []).includes(m.id);
                  // Max is enforced, not just complained about: at the
                  // most, unpicked choices cannot be ticked (max-1
                  // groups replace the pick instead).
                  const atMax =
                    g.maxSelections > 1 && (picked[g.id] ?? []).length >= g.maxSelections;
                  return (
                    <li key={m.id}>
                      <label className={`flex min-h-touch items-center gap-2 rounded-control px-2 text-base ${atMax && !isPicked ? "opacity-50" : ""}`}>
                        <input
                          type="checkbox"
                          className="h-5 w-5 shrink-0"
                          checked={isPicked}
                          disabled={atMax && !isPicked}
                          onChange={(e) =>
                            setPicked((state) => {
                              const current = state[g.id] ?? [];
                              if (e.target.checked && g.maxSelections > 1 && current.length >= g.maxSelections)
                                return state;
                              const next = e.target.checked
                                ? g.maxSelections === 1
                                  ? [m.id]
                                  : [...current, m.id]
                                : current.filter((x) => x !== m.id);
                              return { ...state, [g.id]: next };
                            })
                          }
                        />
                        <span className="flex-1">{m.name}</span>
                        <span className="font-semibold">
                          {delta > 0 ? `+${money(delta, item.currency)}` : "free"}
                          {branch && delta !== m.priceDelta ? (
                            <span className="ms-1 text-sm font-normal text-muted">
                              (usually {m.priceDelta > 0 ? `+${money(m.priceDelta, item.currency)}` : "free"})
                            </span>
                          ) : null}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {problem ? <p className="mt-1 text-sm font-medium text-warning" role="status">{problem}</p> : null}
          </fieldset>
        );
      })}

      <div className="mb-4 flex items-center gap-3">
        <span className="text-sm font-semibold text-ink" id={`preview-qty-${item.id}`}>How many</span>
        <span className="flex items-center gap-1" role="group" aria-labelledby={`preview-qty-${item.id}`}>
          <button type="button" className={stepperBtn} disabled={quantity <= 1} aria-label="One less" onClick={() => setQuantity((q) => Math.max(1, q - 1))}>
            −
          </button>
          <span className="min-w-9 text-center text-base font-extrabold tabular-nums" aria-live="polite">{quantity}</span>
          <button type="button" className={stepperBtn} disabled={quantity >= 20} aria-label="One more" onClick={() => setQuantity((q) => Math.min(20, q + 1))}>
            +
          </button>
        </span>
        <span className="text-sm text-muted">Preview only — up to 20 here.</span>
      </div>

      <div className="rounded-card border border-line bg-brand-soft/50 p-3" role="status">
        {!item.isAvailable ? (
          <p className="text-base font-semibold">Sold out — customers cannot order this right now, so there is no total to show.</p>
        ) : branch && !soldHere ? (
          <p className="text-base font-semibold">Not sold at {branch.name} — customers there cannot order this, so there is no total to show.</p>
        ) : needsSize ? (
          <p className="text-base font-semibold">Pick a size to see the price.</p>
        ) : unitPrice == null ? (
          <p className="text-base font-semibold">No price yet — this food cannot be sold until it has a price or sizes.</p>
        ) : (
          <p className="text-base">
            Customer would pay{" "}
            <span className="text-base font-extrabold text-brand-deep">
              {money(Math.round(unitPrice * quantity * 100) / 100, item.currency)}
            </span>
            {quantity > 1 ? <span className="text-muted"> ({money(unitPrice, item.currency)} each)</span> : null}
            {problems.length > 0 ? (
              <span className="block text-sm font-medium text-warning">{problems[0]}</span>
            ) : null}
          </p>
        )}
      </div>
    </Dialog>
  );
}
